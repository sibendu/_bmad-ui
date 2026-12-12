import type { IncomingMessage, ServerResponse } from "node:http";
import type { RuntimeState } from "../runtime/index.js";
import {
  activeWorkflowSkill,
  ensureRunningProcessStateIsFresh,
  markZombieAnalyticsSessionsFailed,
  runningProcess,
  runningProcessCanAcceptInput,
  runningSessionProcesses,
  setActiveWorkflowSkill,
} from "../runtime/index.js";
import {
  STORY_WORKFLOW_STEPS,
  loadSprintOverview,
  summarizeEpicSteps,
} from "../sprint/index.js";
import {
  buildDependencyTree,
  loadStoryDependencies,
  parseEpicMarkdownRows,
  readEpicsContent,
  summarizeEpicConsistency,
} from "../epics/index.js";
import { getExternalCliProcesses } from "../logs/index.js";
import {
  analyticsToRuntimeSession,
  readAnalyticsStore,
  upsertAnalyticsSession,
} from "../analytics/index.js";
import { readAgentSessionsFile } from "../analytics/index.js";
import { listArtifactFiles } from "../artifacts.js";
import { loadV7Tree, v7StoryDependencies } from "../bmad-v7.js";

export async function buildOverviewPayload() {
  ensureRunningProcessStateIsFresh();
  const store = await readAnalyticsStore();
  const analyticsSessions = Object.values(store.sessions);
  await markZombieAnalyticsSessionsFailed(analyticsSessions, upsertAnalyticsSession);
  const tree = await loadV7Tree();
  const sprintOverview = await loadSprintOverview(analyticsSessions, tree);
  const externalProcesses = await getExternalCliProcesses();
  const epicsContent = (await readEpicsContent()) ?? "";
  const parsedEpicRows = tree ? tree.epics.map((epic) => ({
    id: `epic-${epic.number}`,
    number: epic.number,
    label: epic.title,
    dependsOn: tree.epics.filter((other) => epic.after.some((entry) =>
      String(entry) === String(other.number) || entry === other.slug,
    )).map((other) => `epic-${other.number}`),
  })) : parseEpicMarkdownRows(epicsContent);
  const dependencyTree = {
    nodes: buildDependencyTree(parsedEpicRows, sprintOverview),
  };
  const epicConsistency = summarizeEpicConsistency(parsedEpicRows, sprintOverview);
  const currentStoryIds = new Set(sprintOverview.stories.map((story) => story.id));
  const overrides = loadStoryDependencies();
  const ticketDependencies = v7StoryDependencies(tree);
  const storyDependencies = Object.fromEntries(
    Object.entries({ ...ticketDependencies, ...overrides })
      .filter(([storyId]) => currentStoryIds.has(storyId))
      .map(([storyId, dependencies]) => [
        storyId,
        [...new Set([...(ticketDependencies[storyId] ?? []), ...dependencies])]
          .filter((dependencyId) => currentStoryIds.has(dependencyId)),
      ]),
  );

  const [planningArtifactFiles, implementationArtifactFiles, agentSessions] =
    await Promise.all([
      listArtifactFiles("planning-artifacts").then((files) =>
        files.map((file) => file.relativePath),
      ),
      listArtifactFiles("implementation-artifacts").then((files) =>
        files.map((file) => file.relativePath),
      ),
      readAgentSessionsFile(),
    ]);

  const runningSession = analyticsSessions.find((s) => s.status === "running");
  if (runningSession) {
    setActiveWorkflowSkill(runningSession.skill);
  } else if (activeWorkflowSkill && !runningSessionProcesses.size) {
    setActiveWorkflowSkill(null);
  }

  const runtimeSessions = analyticsSessions.map(analyticsToRuntimeSession);
  const pseudoRuntimeState: RuntimeState = {
    status: "idle",
    startedAt: "",
    updatedAt: "",
    currentStage: "",
    dryRun: false,
    execute: true,
    nonInteractive: true,
    targetStory: null,
    parallelCandidate: null,
    sessions: runtimeSessions,
    notes: [],
  };

  return {
    ...(tree ? { bmadVersion: 7 as const } : {}),
    steps: STORY_WORKFLOW_STEPS,
    epicSteps: summarizeEpicSteps(analyticsSessions),
    sprintOverview,
    runtimeState: pseudoRuntimeState,
    agentRunner: {
      isRunning: runningProcess !== null,
      canSendInput: runningProcessCanAcceptInput,
      isNonInteractive: true,
    },
    externalProcesses,
    dependencyTree,
    epicConsistency,
    storyDependencies,
    planningArtifactFiles,
    implementationArtifactFiles,
    activeWorkflowSkill,
    agentSessions,
  };
}

export async function handleOverviewRoutes(
  requestUrl: URL,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  if (requestUrl.pathname === "/api/overview" && req.method === "GET") {
    try {
      const payload = await buildOverviewPayload();
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    } catch (error) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: String(error) }));
    }
    return true;
  }

  if (requestUrl.pathname === "/api/events/overview" && req.method === "GET") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    });

    let lastPayload = "";

    const push = async () => {
      try {
        const payload = await buildOverviewPayload();
        const nextPayload = JSON.stringify(payload);
        if (nextPayload !== lastPayload) {
          lastPayload = nextPayload;
          res.write(`data: ${nextPayload}\n\n`);
        }
      } catch (error) {
        res.write(
          `event: error\ndata: ${JSON.stringify({ error: String(error) })}\n\n`,
        );
      }
    };

    await push();
    const interval = setInterval(push, 1000);
    req.on("close", () => clearInterval(interval));

    return true;
  }

  return false;
}
