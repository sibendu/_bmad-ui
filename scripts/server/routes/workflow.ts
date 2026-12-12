import { existsSync } from "node:fs";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { v7Workflow } from "../../../src/lib/bmad-workflows.js";
import { getV7Project, getV7Story, loadV7Tree, v7StoryDependencies } from "../bmad-v7.js";
import {
  DEFAULT_WORKFLOW_MODEL,
  getEpicIdFromStoryId,
  persistSessionAnalytics,
  readAnalyticsStore,
  sessionToAnalyticsUpdate,
  SKILL_MODEL_OVERRIDES,
  upsertAnalyticsSession,
  zeroUsage,
} from "../analytics/index.js";
import {
  getDefaultReasoningEffort,
  getReasoningConfigForModel,
  isReasoningEffortAllowed,
} from "../../../model-config.js";
import {
  buildAgentCommand,
  buildAutoResolveInstructions,
  createRuntimeSession,
  ensureRunningProcessStateIsFresh,
  incrementSessionIdCounter,
  runningSessionProcesses,
  setActiveWorkflowSkill,
  startRuntimeSession,
} from "../runtime/index.js";
import { loadStoryDependencies } from "../epics/index.js";
import { agentsDir, artifactsRoot } from "../paths.js";
import { loadSprintOverview } from "../sprint/index.js";
import {
  type PlanningArtifactKind,
  listArtifactFiles,
  planningArtifactsDir,
  readPlanningArtifact,
} from "../artifacts.js";
import { parseJsonBody } from "./utils.js";

const WORKFLOW_STEP_DETAIL_PATH_REGEX =
  /^\/api\/workflow-step\/(planning|solutioning)\/(prd|ux|architecture)$/;

const runtimeLogsDir = path.join(agentsDir, "logs");

const workflowSkipSchema = z.object({ stepId: z.string().optional() });
const workflowRunSkillSchema = z.object({
  skill: z.string().optional(),
  model: z.string().optional(),
  reasoningEffort: z.string().optional(),
  storyId: z.string().optional(),
  epicId: z.string().optional(),
  prompt: z.string().optional(),
  autoResolve: z.boolean().optional(),
});

type WorkflowStepDetailKey =
  | "planning/prd"
  | "planning/ux"
  | "solutioning/architecture";

type WorkflowStepDetailResponse = {
  phase: { id: string; name: string; number: number };
  step: {
    id: string;
    name: string;
    description: string;
    skill: string;
    isOptional: boolean;
    isCompleted: boolean;
    isSkipped: boolean;
  };
  artifact: {
    status: "present" | "skipped" | "missing";
    filePath: string | null;
    markdownContent: string | null;
  };
  skillSummary: {
    overview: string;
    questionThemes: Array<{ theme: string; questions: string[] }>;
    sourceFiles: string[];
  };
};

const WORKFLOW_STEP_DETAIL_METADATA: Record<
  WorkflowStepDetailKey,
  {
    phase: { id: string; name: string; number: number };
    step: {
      id: string;
      name: string;
      description: string;
      skill: string;
      isOptional: boolean;
    };
    artifactKind: PlanningArtifactKind;
    skippedPattern: (files: string[]) => boolean;
    skillSummary: WorkflowStepDetailResponse["skillSummary"];
  }
> = {
  "planning/prd": {
    phase: { id: "planning", name: "Planning", number: 2 },
    step: {
      id: "prd",
      name: "Product Requirements (PRD)",
      description:
        "Expert-led facilitation to produce your Product Requirements Document — the single source of truth for scope and goals.",
      skill: "bmad-create-prd",
      isOptional: false,
    },
    artifactKind: "prd",
    skippedPattern: (files) => files.some((f) => f === "prd.skipped"),
    skillSummary: {
      overview:
        "bmad-create-prd facilitates a structured product-discovery session to produce a complete PRD. The skill walks through classification, vision, success criteria, and scoping to anchor all downstream decisions.",
      questionThemes: [
        {
          theme: "Classification & Discovery",
          questions: [
            "What type of product is this — web app, API, CLI, mobile, or other?",
            "What domain or industry does it serve?",
            "How complex is this initiative — greenfield prototype, feature extension, or full platform?",
            "Is this a greenfield project or does it extend an existing codebase?",
          ],
        },
        {
          theme: "Vision & Differentiation",
          questions: [
            "What is the core insight that makes this product valuable?",
            "How is this differentiated from existing solutions?",
            "What deeper problem does this solve beyond the surface request?",
            "Why is now the right time to build this?",
            "What does future-state success look like in 12–18 months?",
          ],
        },
        {
          theme: "Success Criteria",
          questions: [
            "What does a successful user experience look like after first use?",
            "What are the measurable business outcomes?",
            "What defines technical success — reliability, latency, scale?",
            "What quantitative targets should the product hit?",
          ],
        },
        {
          theme: "Scope & MVP",
          questions: [
            "What must be in the MVP?",
            "What features are intentionally deferred to later phases?",
            "What are the key technical, market, or resource risks?",
          ],
        },
      ],
      sourceFiles: [
        ".github/skills/bmad-create-prd/steps-c/step-02-discovery.md",
        ".github/skills/bmad-create-prd/steps-c/step-02b-vision.md",
        ".github/skills/bmad-create-prd/steps-c/step-03-success.md",
        ".github/skills/bmad-create-prd/steps-c/step-08-scoping.md",
      ],
    },
  },
  "planning/ux": {
    phase: { id: "planning", name: "Planning", number: 2 },
    step: {
      id: "ux",
      name: "UX Design",
      description:
        "Plan UX patterns, user flows, and design specifications. Recommended if a UI is a primary piece of the project.",
      skill: "bmad-create-ux-design",
      isOptional: true,
    },
    artifactKind: "ux",
    skippedPattern: (files) => files.some((f) => f === "ux.skipped"),
    skillSummary: {
      overview:
        "bmad-create-ux-design guides a UX discovery session to document user experience patterns, flows, and emotional design intent. The skill surfaces what users need, how they interact with the product, and the emotional quality the interface should convey.",
      questionThemes: [
        {
          theme: "Project & User Understanding",
          questions: [
            "What is being built, and who is the primary user?",
            "What frustrations do users have with existing solutions?",
            "What is the main job the user needs to accomplish?",
            "What context do users operate in — desktop, mobile, high-stress, casual?",
          ],
        },
        {
          theme: "Core Experience",
          questions: [
            "What is the single most important action the UI must make effortless?",
            "What platform or device context shapes the interaction model?",
            "What are the two or three interactions that define success for a new user?",
            "What critical moments must never feel frustrating or confusing?",
          ],
        },
        {
          theme: "Emotional Response",
          questions: [
            "How should users feel after completing their primary task?",
            "What emotional journey should the product create from first use to mastery?",
            "What micro-interactions or feedback moments build trust and delight?",
            "What design choices communicate clarity, reliability, or playfulness?",
          ],
        },
      ],
      sourceFiles: [
        ".github/skills/bmad-create-ux-design/steps/step-02-discovery.md",
        ".github/skills/bmad-create-ux-design/steps/step-03-core-experience.md",
        ".github/skills/bmad-create-ux-design/steps/step-04-emotional-response.md",
      ],
    },
  },
  "solutioning/architecture": {
    phase: { id: "solutioning", name: "Solutioning", number: 3 },
    step: {
      id: "architecture",
      name: "Architecture",
      description:
        "Document technical design decisions — stack, data models, APIs, and infrastructure — so AI agents stay consistent.",
      skill: "bmad-create-architecture",
      isOptional: false,
    },
    artifactKind: "architecture",
    skippedPattern: (files) => files.some((f) => f === "architecture.skipped"),
    skillSummary: {
      overview:
        "bmad-create-architecture produces a complete technical architecture document covering stack decisions, data models, API design, and infrastructure. It ensures AI implementation agents stay consistent with the intended technical direction throughout development.",
      questionThemes: [
        {
          theme: "Context Analysis",
          questions: [
            "What functional and non-functional requirements have architectural implications?",
            "What are the cross-cutting concerns — auth, logging, error handling, observability?",
            "What scale and concurrency expectations should the design accommodate?",
            "What technical constraints exist from the team, budget, or existing systems?",
            "What UX decisions directly drive technical requirements?",
          ],
        },
        {
          theme: "Starter & Technical Preferences",
          questions: [
            "What language and framework should be used for each service or layer?",
            "What database and storage solutions fit the data model?",
            "How should the system be deployed — serverless, containers, PaaS?",
            "What third-party integrations or APIs must be accounted for?",
            "Is there a starter template or boilerplate to build from?",
          ],
        },
        {
          theme: "Core Architecture Decisions",
          questions: [
            "What is the data model and how is state managed across the system?",
            "How is authentication and authorization handled?",
            "What API style is used — REST, GraphQL, tRPC, or other?",
            "What frontend architecture patterns govern component structure and data flow?",
            "What are the infrastructure and deployment decisions that constrain implementation?",
          ],
        },
      ],
      sourceFiles: [
        ".github/skills/bmad-create-architecture/steps/step-02-context.md",
        ".github/skills/bmad-create-architecture/steps/step-03-starter.md",
        ".github/skills/bmad-create-architecture/steps/step-04-decisions.md",
      ],
    },
  },
};

export async function buildWorkflowStepDetailPayload(
  phaseId: string,
  stepId: string,
): Promise<WorkflowStepDetailResponse | null> {
  const key = `${phaseId}/${stepId}` as WorkflowStepDetailKey;
  const meta = WORKFLOW_STEP_DETAIL_METADATA[key];
  if (!meta) {
    return null;
  }

  const files = (await listArtifactFiles("planning-artifacts")).map(
    (file) => file.relativePath,
  );

  const isSkipped = meta.skippedPattern(files);
  const artifact = await readPlanningArtifact(meta.artifactKind);

  let markdownContent: string | null = null;
  let artifactStatus: "present" | "skipped" | "missing" = "missing";
  let filePath: string | null = null;

  if (isSkipped) {
    artifactStatus = "skipped";
  } else if (artifact) {
    artifactStatus = "present";
    filePath = path.relative(
      path.join(artifactsRoot, ".."),
      artifact.artifact.absolutePath,
    );
    markdownContent = artifact.content;
  }

  const isCompleted = artifactStatus === "present";
  const v7 = getV7Project();
  const workflow = v7 ? v7Workflow(meta.step.skill) : null;
  return {
    phase: meta.phase,
    step: {
      ...meta.step,
      ...(workflow ? { skill: workflow.skill } : {}),
      isCompleted,
      isSkipped,
    },
    artifact: {
      status: artifactStatus,
      filePath,
      markdownContent,
    },
    skillSummary: workflow && v7 ? {
      overview: workflow.task ?? meta.step.description,
      questionThemes: [],
      sourceFiles: [".agents/skills", ".claude/skills", ".github/skills"]
        .map((folder) => `${folder}/${workflow.skill}/SKILL.md`)
        .filter((file) => existsSync(path.join(v7.root, file))).slice(0, 1),
    } : meta.skillSummary,
  };
}

const MAX_CUSTOM_PROMPT_LENGTH = 10_000;
const EXCLUSIVE_SKILLS = new Set([
  "bmad-quick-dev",
  "bmad-dev-story",
  "bmad-build",
  "bmad-code-review",
]);
const STORY_SLUG_REGEX = /\b(\d+-\d+[a-z]*-[a-z0-9][a-z0-9-]*)\b/i;
const STORY_LABEL_REGEX = /\bstory\s+(\d+)\.(\d+[a-z]*)\b/i;
const STORY_TARGET_SKILLS = new Set([
  "bmad-quick-dev",
  "bmad-create-story",
  "bmad-dev-story",
  "bmad-build",
  "bmad-code-review",
]);
const PROJECT_SCAN_BOUNDARY_INSTRUCTIONS = [
  "Project scan boundaries:",
  "- Follow AGENTS.md.",
  "- Do not recursively scan dependency, generated, cache, virtual environment, or agent-runtime folders unless the user explicitly asks for one by name.",
  "- Excluded folders include node_modules, apps/*/node_modules, .venv, .git, _bmad, _bmad-ui, _bmad-output, .agents, .claude, .opencode, graphify-out, dist, build, coverage, and reports.",
  "- Targeted reads of specific files inside excluded folders are allowed only when the task directly concerns that file.",
].join("\n");

async function inferStoryIdFromPrompt(
  skill: string,
  prompt: string | null,
): Promise<string | null> {
  if (!prompt || !STORY_TARGET_SKILLS.has(skill)) {
    return null;
  }

  const ref = prompt.match(/^\s*\/bmad-[a-z-]+\s+(\d+\.\d+[a-z]*)\b/im)?.[1];
  if (ref) {
    const tree = await loadV7Tree();
    const story = tree?.epics.flatMap((epic) => epic.stories).find((ticket) => ticket.ref === ref);
    if (story) return story.id;
  }

  const commandPattern = new RegExp(`^\\s*/${skill}\\s+(${STORY_SLUG_REGEX.source})`, "im");
  const commandMatch = prompt.match(commandPattern);
  if (commandMatch?.[1]) {
    return commandMatch[1].toLowerCase();
  }

  const slugMatch = prompt.match(STORY_SLUG_REGEX);
  if (slugMatch?.[1]) {
    return slugMatch[1].toLowerCase();
  }

  const labelMatch = prompt.match(STORY_LABEL_REGEX);
  if (!labelMatch) {
    return null;
  }

  const targetPrefix = `${labelMatch[1]}-${labelMatch[2]}-`;
  const analyticsStore = await readAnalyticsStore();
  const overview = await loadSprintOverview(Object.values(analyticsStore.sessions));
  return overview.stories.find((story) => story.id.startsWith(targetPrefix))?.id ?? null;
}

export async function handleWorkflowRoutes(
  requestUrl: URL,
  req: IncomingMessage,
  res: ServerResponse,
): Promise<boolean> {
  if (requestUrl.pathname === "/api/workflow/skip-step" && req.method === "POST") {
    try {
      const rawBody = await parseJsonBody<unknown>(req);
      const body = workflowSkipSchema.parse(rawBody);
      const stepId = body.stepId?.trim();
      if (!stepId || !/^[a-z0-9-]+$/.test(stepId)) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "valid stepId is required" }));
        return true;
      }
      const folder = getV7Project()?.initiative ?? planningArtifactsDir;
      const skipFilePath = path.join(folder, `${stepId}.skipped`);
      await mkdir(folder, { recursive: true });
      await writeFile(skipFilePath, "", "utf8");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "skipped", stepId }));
    } catch (skipError) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: String(skipError) }));
    }
    return true;
  }

  if (requestUrl.pathname === "/api/workflow/unskip-step" && req.method === "POST") {
    try {
      const rawBody = await parseJsonBody<unknown>(req);
      const body = workflowSkipSchema.parse(rawBody);
      const stepId = body.stepId?.trim();
      if (!stepId || !/^[a-z0-9-]+$/.test(stepId)) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "valid stepId is required" }));
        return true;
      }
      const folders = new Set([planningArtifactsDir, getV7Project()?.initiative]);
      for (const folder of folders) {
        if (!folder) continue;
        await unlink(path.join(folder, `${stepId}.skipped`)).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        });
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "unskipped", stepId }));
    } catch (unskipError) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: String(unskipError) }));
    }
    return true;
  }

  if (requestUrl.pathname === "/api/artifacts/files" && req.method === "GET") {
    const dir = requestUrl.searchParams.get("dir") ?? "planning";
    try {
      const files = (await listArtifactFiles(
            dir === "implementation"
              ? "implementation-artifacts"
              : "planning-artifacts",
          )).map((file) => file.relativePath);
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(files));
    } catch (filesError) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: String(filesError) }));
    }
    return true;
  }

  const workflowStepDetailMatch = WORKFLOW_STEP_DETAIL_PATH_REGEX.exec(requestUrl.pathname);
  if (workflowStepDetailMatch && req.method === "GET") {
    try {
      const phaseId = workflowStepDetailMatch[1];
      const stepId = workflowStepDetailMatch[2];
      const payload = await buildWorkflowStepDetailPayload(phaseId, stepId);
      if (!payload) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({ error: `workflow step not found: ${phaseId}/${stepId}` }),
        );
        return true;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(payload));
    } catch (stepError) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: String(stepError) }));
    }
    return true;
  }

  if (requestUrl.pathname === "/api/workflow/run-skill" && req.method === "POST") {
    try {
      ensureRunningProcessStateIsFresh();

      const rawBody = await parseJsonBody<unknown>(req);
      const body = workflowRunSkillSchema.parse(rawBody);
      const skill = body.skill?.trim();
      const requestedModel = body.model?.trim() || null;
      const requestedReasoningEffort = body.reasoningEffort?.trim() || null;
      let storyId = body.storyId?.trim() || null;
      const epicId = body.epicId?.trim() || null;
      const rawPrompt = body.prompt?.trim() || null;
      const autoResolve = body.autoResolve === true;

      if (!skill) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "skill is required" }));
        return true;
      }

      if (rawPrompt && (storyId || epicId)) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({ error: "prompt cannot be combined with storyId or epicId" }),
        );
        return true;
      }

      const customPrompt = rawPrompt
        ? rawPrompt
            .slice(0, MAX_CUSTOM_PROMPT_LENGTH)
            // biome-ignore lint/suspicious/noControlCharactersInRegex: intentional control char strip
            .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, "")
        : null;

      const isValidSkill = /^[a-z0-9-]+$/.test(skill);
      if (!isValidSkill) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid skill" }));
        return true;
      }

      storyId = storyId ?? (await inferStoryIdFromPrompt(skill, customPrompt));
      const project = getV7Project();
      const tree = project && (storyId || epicId) ? await loadV7Tree(project) : null;
      const ticket = getV7Story(tree, storyId ?? "");
      const ticketEpic = tree?.epics.find((epic) => `epic-${epic.number}` === epicId);
      if (tree && ((storyId && !ticket) || (epicId && !ticketEpic))) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "The selected epic or story is not in the active BMad initiative." }));
        return true;
      }
      if (ticket?.status === "blocked" && EXCLUSIVE_SKILLS.has(skill)) {
        res.writeHead(409, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "The BMad ticket is blocked." }));
        return true;
      }

      if (requestedModel && !/^[a-zA-Z0-9._:-]+$/.test(requestedModel)) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid model" }));
        return true;
      }

      if (
        requestedReasoningEffort &&
        !/^[a-zA-Z0-9._:-]+$/.test(requestedReasoningEffort)
      ) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "invalid reasoning effort" }));
        return true;
      }

      if (storyId && runningSessionProcesses.size > 0) {
        const storeForDupCheck = await readAnalyticsStore();
        const duplicateSession = Object.entries(storeForDupCheck.sessions).find(
          ([id, s]) =>
            runningSessionProcesses.has(id) &&
            s.storyId === storyId &&
            s.skill === skill,
        );
        if (duplicateSession) {
          res.writeHead(409, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error: `${skill} is already running for story ${storyId}`,
            }),
          );
          return true;
        }
      }

      if (EXCLUSIVE_SKILLS.has(skill) && runningSessionProcesses.size > 0) {
        const storeForConflictCheck = await readAnalyticsStore();
        const deps = loadStoryDependencies();
        for (const [id, prerequisites] of Object.entries(v7StoryDependencies(tree))) {
          deps[id] = [...new Set([...(deps[id] ?? []), ...prerequisites])];
        }

        const runningStoryIds = new Set<string>();
        for (const [runId, runSess] of Object.entries(storeForConflictCheck.sessions)) {
          if (runningSessionProcesses.has(runId) && runSess.storyId) {
            runningStoryIds.add(runSess.storyId);
          }
        }

        const hasConflict =
          storyId !== null &&
          [...runningStoryIds].some((runningId) => {
            const newDeps = deps[storyId] ?? [];
            const runningDeps = deps[runningId] ?? [];
            return (
              newDeps.includes(runningId) || runningDeps.includes(storyId)
            );
          });

        const sameStoryRunning = storyId !== null && runningStoryIds.has(storyId);

        if (hasConflict || sameStoryRunning) {
          res.writeHead(409, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "another orchestrator task is running" }));
          return true;
        }
      }

      await mkdir(runtimeLogsDir, { recursive: true });

      const timestamp = Date.now();
      const sessionId = `workflow-${skill}-${timestamp}-${incrementSessionIdCounter()}`;
      const promptPath = path.join(runtimeLogsDir, `${sessionId}.prompt.txt`);
      const logPath = path.join(runtimeLogsDir, `${sessionId}.log`);

      const skillModel =
        requestedModel ?? SKILL_MODEL_OVERRIDES[skill] ?? DEFAULT_WORKFLOW_MODEL;
      const reasoningConfig = getReasoningConfigForModel(skillModel);
      const reasoningEffort = reasoningConfig
        ? requestedReasoningEffort ?? getDefaultReasoningEffort(skillModel)
        : null;

      if (
        reasoningConfig &&
        reasoningEffort &&
        !isReasoningEffortAllowed(skillModel, reasoningEffort)
      ) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "unsupported reasoning effort for model" }));
        return true;
      }

      const autoResolveInstructions = autoResolve && !project
        ? buildAutoResolveInstructions(skill)
        : null;

      const workflow = project ? v7Workflow(skill) : { skill, task: undefined };
      const target = ticket?.ref ?? ticketEpic?.slug ?? storyId ?? epicId;
      const taskPrompt = [
        target ? `/${workflow.skill} ${target}` : `/${workflow.skill}`,
        ...(workflow.task ? [workflow.task] : []),
        ...(ticket ? [`Use v7 ticket ${ticket.ref} (${ticket.title}) in the active initiative.`] : []),
        ...(ticketEpic ? [`Use epic ${ticketEpic.slug} in the active initiative.`] : []),
        ...(project && autoResolve && skill === "bmad-code-review" ? [
          "Run a thorough review. Resolve actionable findings and run verification. Leave any unresolved findings in the ticket plan.",
        ] : []),
        ...(project && customPrompt?.startsWith(`/${skill}`) ? [
          "Treat the leading command in the additional instructions as the requested workflow action above.",
        ] : []),
        `Model: ${skillModel}`,
        ...(reasoningEffort ? [`Reasoning: ${reasoningEffort}`] : []),
        ...(storyId ? [`Story: ${storyId}`] : []),
        ...(customPrompt ? ["", "Additional instructions:", customPrompt] : []),
        ...(autoResolveInstructions ? ["", autoResolveInstructions] : []),
      ].join("\n");
      const prompt = `${PROJECT_SCAN_BOUNDARY_INSTRUCTIONS}\n\n${taskPrompt}`;

      await writeFile(promptPath, `${prompt}\n`, "utf8");
      await writeFile(logPath, "", "utf8");

      const command = buildAgentCommand(skillModel, promptPath, reasoningEffort);
      const session = createRuntimeSession({
        id: sessionId,
        skill,
        model: skillModel,
        reasoningEffort,
        storyId,
        command,
        promptPath,
        logPath,
      });

      await upsertAnalyticsSession({
        sessionId: session.id,
        storyId: session.storyId,
        epicId: getEpicIdFromStoryId(session.storyId),
        skill: session.skill,
        model: session.model,
        reasoningEffort: session.reasoningEffort ?? null,
        status: "planned",
        startedAt: session.startedAt,
        endedAt: null,
        usage: zeroUsage(),
        logPath: session.logPath,
        promptPath: session.promptPath,
        command: session.command,
        worktreePath: session.worktreePath,
      });

      await startRuntimeSession(session, {
        upsertSession: upsertAnalyticsSession,
        toAnalyticsUpdate: sessionToAnalyticsUpdate,
        persistSessionAnalytics,
      });
      setActiveWorkflowSkill(skill);

      res.writeHead(202, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "started", sessionId }));
    } catch (runSkillError) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: String(runSkillError) }));
    }
    return true;
  }

  return false;
}
