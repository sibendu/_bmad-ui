import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { z } from "zod";
import { getCatalogAgent, type AgentEntry } from "../../../src/lib/agent-catalog.js";
import {
  type AgentChat,
  type AgentChatTurn,
  MAX_AGENT_MESSAGE_LENGTH,
} from "../../../src/lib/agent-chat.js";
import { uiProjectStateDir } from "../paths.js";
import { runConversationTurn } from "../runtime/agent-chat.js";
import { parseJsonBody } from "./utils.js";

const agentChatPath = /^\/api\/agent-chat\/([a-z0-9-]+)$/;
const chatDir = path.join(uiProjectStateDir, "agent-conversations");
const activeTurns = new Map<string, string>();

const messageSchema = z.object({
  id: z.string().uuid(),
  message: z.string().trim().min(1).max(MAX_AGENT_MESSAGE_LENGTH),
});

function chatPath(agentId: string): string {
  return path.join(chatDir, `${agentId}.json`);
}

async function readChat(agentId: string, pendingId?: string): Promise<AgentChat> {
  let history: AgentChat;
  try {
    history = JSON.parse(await readFile(chatPath(agentId), "utf8"));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { turns: [] };
    throw error;
  }
  return {
    turns: history.turns.map((turn) =>
      turn.status === "pending" && turn.id !== pendingId
        ? { ...turn, status: "failed", error: "The agent run was interrupted. Check the project before resending." }
        : turn,
    ),
  };
}

async function saveChat(agentId: string, history: AgentChat): Promise<void> {
  await mkdir(chatDir, { recursive: true });
  const temp = path.join(chatDir, `${randomUUID()}.tmp`);
  try {
    await writeFile(temp, JSON.stringify(history), { encoding: "utf8", mode: 0o600 });
    await rename(temp, chatPath(agentId));
  } finally {
    await rm(temp, { force: true }).catch(() => {});
  }
}

async function finishTurn(
  agent: AgentEntry,
  history: AgentChat,
  input: z.infer<typeof messageSchema>,
): Promise<void> {
  let turn: AgentChatTurn;
  try {
    const reply = await runConversationTurn(agent, history.turns, input.message);
    turn = { ...input, status: "complete", reply };
  } catch (error) {
    console.error(`[agent-chat] ${agent.id}:`, (error as Error).message);
    turn = {
      ...input,
      status: "failed",
      error: "The agent could not reply. Check the development server output for details.",
    };
  }
  try {
    await saveChat(agent.id, { turns: [...history.turns, turn] });
  } catch (error) {
    console.error("[agent-chat] Failed to save the conversation:", error);
  } finally {
    activeTurns.delete(agent.id);
  }
}

function replyJson(res: ServerResponse, status: number, body: AgentChat | { error: string }) {
  res.writeHead(status, { "Cache-Control": "no-store", "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export async function handleAgentChatRoutes(
  url: URL,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const match = agentChatPath.exec(url.pathname);
  if (!match) return false;

  const agent = getCatalogAgent(match[1]);
  if (!agent) {
    replyJson(res, 404, { error: "Agent not found." });
    return true;
  }

  try {
    if (req.method === "GET") {
      replyJson(res, 200, await readChat(agent.id, activeTurns.get(agent.id)));
      return true;
    }
    if (req.method === "DELETE") {
      if (activeTurns.has(agent.id)) {
        replyJson(res, 409, { error: `Wait for ${agent.name} to finish before resetting the chat.` });
        return true;
      }
      activeTurns.set(agent.id, randomUUID());
      try {
        await rm(chatPath(agent.id), { force: true });
      } finally {
        activeTurns.delete(agent.id);
      }
      replyJson(res, 200, { turns: [] });
      return true;
    }
    if (req.method !== "POST") {
      res.setHeader("Allow", "GET, POST, DELETE");
      replyJson(res, 405, { error: "Method not allowed." });
      return true;
    }
    if (req.headers["content-type"]?.split(";")[0].trim().toLowerCase() !== "application/json") {
      replyJson(res, 415, { error: "Send messages as JSON." });
      return true;
    }
    const input = messageSchema.safeParse(await parseJsonBody<unknown>(req).catch(() => null));
    if (!input.success) {
      replyJson(res, 400, { error: `Enter a message up to ${MAX_AGENT_MESSAGE_LENGTH.toLocaleString("en-US")} characters.` });
      return true;
    }
    const activeId = activeTurns.get(agent.id);
    if (activeId) {
      if (activeId === input.data.id) {
        const history = await readChat(agent.id, activeId);
        if (history.turns.some((turn) => turn.id === activeId)) {
          replyJson(res, 202, history);
          return true;
        }
      }
      replyJson(res, 409, { error: `${agent.name} is still working on the previous message.` });
      return true;
    }
    activeTurns.set(agent.id, input.data.id);
    let history: AgentChat;
    let pending: AgentChat;
    try {
      history = await readChat(agent.id);
      if (history.turns.some((turn) => turn.id === input.data.id)) {
        activeTurns.delete(agent.id);
        replyJson(res, 200, history);
        return true;
      }
      pending = { turns: [...history.turns, { ...input.data, status: "pending" }] };
      await saveChat(agent.id, pending);
    } catch (error) {
      activeTurns.delete(agent.id);
      throw error;
    }
    void finishTurn(agent, history, input.data);
    replyJson(res, 202, pending);
  } catch (error) {
    console.error("[agent-chat] Conversation request failed:", error);
    replyJson(res, 500, {
      error: req.method === "DELETE"
        ? "The conversation could not be reset. Try again."
        : "The conversation could not be loaded or saved.",
    });
  }
  return true;
}
