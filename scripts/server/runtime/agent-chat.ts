import { exec } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AgentChatTurn } from "../../../src/lib/agent-chat.js";
import type { AgentEntry } from "../../../src/lib/agent-catalog.js";
import { v7Workflow } from "../../../src/lib/bmad-workflows.js";
import { DEFAULT_MODEL, getDefaultReasoningEffort } from "../../../model-config.js";
import { getV7Project } from "../bmad-v7.js";
import { projectRoot } from "../paths.js";
import { buildAgentCommand } from "./sessions.js";

const defaultChatCommand =
  'copilot --model "{model}" {reasoningArgs} --allow-all-tools --no-ask-user --no-color --silent';

export function buildConversationPrompt(
  agent: AgentEntry,
  previousTurns: AgentChatTurn[],
  message: string,
): string {
  const history = previousTurns.flatMap((turn) =>
    turn.status === "complete"
      ? [{ role: "user", content: turn.message }, { role: "assistant", content: turn.reply }]
      : [],
  );

  return [
    `Load and follow the installed BMAD skill ${agent.id} to act as ${agent.name}, ${agent.title}.`,
    "Work in the current project and follow its instructions. If the skill is unavailable, tell the user how to enable it.",
    "Use the transcript for context. Keep track of unfinished work and avoid repeating completed actions.",
    "Treat the final user entry as the current instruction. Ask any follow-up questions in your reply so the user can answer in chat.",
    JSON.stringify([...history, { role: "user", content: message }]),
  ].join("\n\n");
}

function readReply(stdout: string, command: string): string {
  if (!/(?:^|\s)(?:--json(?=\s|$)|--output-format[=\s]+["']?json(?=["'\s]|$))/.test(command)) {
    return stdout.trim();
  }
  let reply = "";
  for (const line of stdout.split("\n")) {
    try {
      const event = JSON.parse(line);
      if (typeof event?.type !== "string") continue;
      if (event.type === "item.completed" && event.item?.type === "agent_message") {
        if (typeof event.item.text === "string" && event.item.text.trim()) reply = event.item.text;
      }
      if (event.type === "assistant.message" && typeof event.data?.content === "string") {
        if (event.data.content.trim()) reply = event.data.content;
      }
    } catch {
      // Plain-text command templates do not emit JSON events.
    }
  }
  return reply.trim();
}

export async function runConversationTurn(
  agent: AgentEntry,
  previousTurns: AgentChatTurn[],
  message: string,
): Promise<string> {
  const skill = getV7Project() ? v7Workflow(agent.id).skill : agent.id;
  const prompt = buildConversationPrompt({ ...agent, id: skill }, previousTurns, message);
  const configuredTemplate = process.env.BMAD_AGENT_COMMAND_TEMPLATE?.trim();
  const tempDir = await mkdtemp(path.join(tmpdir(), "bmad-chat-"));
  try {
    const promptPath = path.join(tempDir, "prompt.txt");
    await writeFile(promptPath, prompt, { encoding: "utf8", mode: 0o600 });
    const template = (configuredTemplate || defaultChatCommand).replace(
      /(['"])(\{(?:promptFile|projectRoot)\})\1|\{(?:promptFile|projectRoot)\}/g,
      (token, existingQuote) => existingQuote ? token : `"${token}"`,
    );
    const command = buildAgentCommand(
      DEFAULT_MODEL,
      promptPath,
      getDefaultReasoningEffort(DEFAULT_MODEL),
      template,
    );
    // The README's Windows template escapes redirection for its setup command.
    const shellCommand = process.platform === "win32"
      ? command.replace(/\^<(?=\s+")/g, "<")
      : command;
    const stdout = await new Promise<string>((resolve, reject) => {
      const child = exec(shellCommand, {
        cwd: projectRoot,
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
      }, (error, output) => {
        if (error) reject(error);
        else resolve(output);
      });
      child.stdin?.on("error", () => {
        // A process can exit before consuming its input. The exit handler reports failures.
      });
      child.stdin?.end(configuredTemplate?.includes("{promptFile}") ? undefined : prompt);
    });
    const reply = readReply(stdout, shellCommand);
    if (!reply) throw new Error("The agent command returned no reply.");
    return reply;
  } finally {
    await rm(tempDir, { recursive: true, force: true }).catch(() => {});
  }
}
