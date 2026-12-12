import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { getV7Story, loadV7Tree, markV7Story } from "../bmad-v7.js";
import {
  analyticsToRuntimeSession,
  readAnalyticsStore,
} from "../analytics/index.js";
import {
  STORY_WORKFLOW_STEPS,
  deriveStoryStepStateFromStatus,
  loadSprintOverview,
} from "../sprint/index.js";
import {
  escapeRegExp,
  getStoryContentFromEpics,
  readEpicsContent,
  syncEpicStatusInSprintContent,
  findStoryMarkdown,
} from "../epics/index.js";
import {
  fallbackSummary,
  getCompletedSessionSummary,
  getExternalCliProcesses,
} from "../logs/index.js";
import { sprintStatusFile } from "../paths.js";
import { runningSessionProcesses } from "../runtime/index.js";

const STORY_STATUS_PATH_REGEX = /^\/api\/story\/([^/]+)\/(mark-review|mark-done)$/;
const STORY_DETAIL_PATH_REGEX = /^\/api\/story\/([^/]+)$/;
const STORY_PREVIEW_PATH_REGEX = /^\/api\/story-preview\/([^/]+)$/;
const LAST_UPDATED_COMMENT_REGEX = /^#\s*last_updated:\s*.*$/m;

export async function handleStoriesRoutes(
  requestUrl: URL,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  const statusMatch = STORY_STATUS_PATH_REGEX.exec(requestUrl.pathname);
  if (statusMatch && req.method === "POST") {
    const storyId = decodeURIComponent(statusMatch[1]);
    const markDone = statusMatch[2] === "mark-done";

    const tree = await loadV7Tree();
    if (tree) {
      const story = getV7Story(tree, storyId);
      const store = runningSessionProcesses.size ? await readAnalyticsStore() : null;
      const hasRunningSession = Object.entries(store?.sessions ?? {}).some(([id, session]) =>
        session.storyId === storyId && runningSessionProcesses.has(id),
      );
      if (!story) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "story not found in the active initiative" }));
      } else if (story.status === "done" && markDone) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "updated", storyId, orchestratorStarted: false }));
      } else if (hasRunningSession || !story.plan || story.status === "done" || story.status === "blocked" ||
        (markDone && story.status !== "built" && story.status !== "in-review")) {
        res.writeHead(409, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Finish the active run and review the built ticket before changing its status." }));
      } else {
        try {
          await markV7Story(tree, story, markDone ? "done" : "in-review");
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ status: "updated", storyId, orchestratorStarted: false }));
        } catch (error) {
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: String(error) }));
        }
      }
      return true;
    }
    if (markDone) return false;

    if (!existsSync(sprintStatusFile)) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "sprint status file not found" }));
      return true;
    }

    const sprintContent = await readFile(sprintStatusFile, "utf8");
    const linePattern = new RegExp(
      `^(${escapeRegExp(storyId)}:\\s*)(backlog|ready-for-dev|in-progress|review|done)$`,
      "m",
    );

    if (!linePattern.test(sprintContent)) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "story not found in sprint status" }));
      return true;
    }

    let nextContent = sprintContent.replace(linePattern, "$1review");
    const epicNumber = Number(storyId.split("-")[0]);
    if (Number.isFinite(epicNumber)) {
      nextContent = syncEpicStatusInSprintContent(nextContent, epicNumber);
    }
    const today = new Date().toISOString().slice(0, 10);
    nextContent = nextContent.replace(
      LAST_UPDATED_COMMENT_REGEX,
      `# last_updated: ${today}`,
    );
    await writeFile(sprintStatusFile, nextContent, "utf8");

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "updated", storyId, orchestratorStarted: false }));
    return true;
  }

  const storyDetailMatch = STORY_DETAIL_PATH_REGEX.exec(requestUrl.pathname);
  if (storyDetailMatch && req.method === "GET") {
    const storyId = decodeURIComponent(storyDetailMatch[1]);
    const storyDetailStore = await readAnalyticsStore();
    const storyDetailSessions = Object.values(storyDetailStore.sessions);

    const tree = await loadV7Tree();
    const overview = await loadSprintOverview(storyDetailSessions, tree);
    const story = overview.stories.find((item) => item.id === storyId);

    if (!story) {
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "story not found" }));
      return true;
    }

    const markdown = tree ? getV7Story(tree, storyId)?.plan : await findStoryMarkdown(storyId);
    const sessions = storyDetailSessions
      .filter((session) => session.storyId === storyId)
      .filter((session) => session.status !== "planned")
      .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))
      .map(analyticsToRuntimeSession);
    const externalProcesses = await getExternalCliProcesses();

    const payload = {
      ...(tree ? { bmadVersion: 7 as const } : {}),
      story: {
        id: story.id,
        status: story.status,
        markdownPath: markdown?.path || null,
        markdownContent: markdown?.content || null,
      },
      steps: await Promise.all(
        STORY_WORKFLOW_STEPS.map(async (step) => {
          const state = tree ? story.steps[step.skill] : deriveStoryStepStateFromStatus(story.status, step.skill);
          const generatedSummary = await getCompletedSessionSummary(
            storyDetailSessions,
            story.id,
            step.skill,
          );

          return {
            skill: step.skill,
            label: step.label,
            state,
            summary:
              generatedSummary ||
              fallbackSummary(step.skill, state, markdown?.path || null),
          };
        }),
      ),
      sessions,
      externalProcesses,
    };

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(payload));
    return true;
  }

  const storyPreviewMatch = STORY_PREVIEW_PATH_REGEX.exec(requestUrl.pathname);
  if (storyPreviewMatch && req.method === "GET") {
    const storyId = decodeURIComponent(storyPreviewMatch[1]);

    let planningContent: { title: string; content: string } | null = null;
    const tree = await loadV7Tree();
    const ticket = getV7Story(tree, storyId);
    if (ticket) planningContent = { title: ticket.title, content: ticket.planning };
    const epicsContent = tree ? null : await readEpicsContent();
    if (epicsContent) {
      try {
        planningContent = getStoryContentFromEpics(epicsContent, storyId);
      } catch {
        // ignore parse errors
      }
    }

    const implMarkdown = tree ? ticket?.plan : await findStoryMarkdown(storyId);

    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        storyId,
        planning: planningContent
          ? { title: planningContent.title, content: planningContent.content }
          : null,
        implementation: implMarkdown
          ? { path: implMarkdown.path, content: implMarkdown.content }
          : null,
      }),
    );
    return true;
  }

  return false;
}
