import { existsSync } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { listArtifactFiles } from "../artifacts.js";
import { loadV7Tree } from "../bmad-v7.js";
import { localEventsPathFromLogPath } from "../logs/events.js";
import {
	agentsDir,
	legacyUiProjectStateDir,
	projectRoot,
	sprintStatusFile,
	uiProjectStateDir,
} from "../paths.js";
import { buildMode, runtimeLogsDir, runtimeStatePath, type RuntimeSession, type RuntimeState } from "../runtime/index.js";
import { SPRINT_STORY_STATUS_REGEX } from "../sprint/index.js";
import type { AgentSession, AnalyticsCostingData, SessionAnalyticsData } from "./costing.js";
import { parseTokenUsageFromCodexEvents, parseTokenUsageFromLog, zeroUsage } from "./costing.js";

export const analyticsStorePath = path.join(agentsDir, "agent-sessions.json");
export const legacyAnalyticsStorePaths: string[] = Array.from(
	new Set(
		[path.join(legacyUiProjectStateDir, "agents", "agent-sessions.json")].filter(
			(legacyPath) => legacyPath !== analyticsStorePath,
		),
	),
);
export const agentSessionsPath = analyticsStorePath;

export type AnalyticsStore = {
	sessions: Record<string, SessionAnalyticsData>;
	costing?: AnalyticsCostingData;
};

function normalizePathText(value: string): string {
	return value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

const normalizedProjectRoot = normalizePathText(projectRoot);
const normalizedUiProjectStateDir = normalizePathText(uiProjectStateDir);
const knownForeignProjectFragments = ["/lorenzogm/bmad-ui"];

function isExactProjectRootMatch(value: unknown): boolean {
	return (
		typeof value === "string" &&
		normalizePathText(value) === normalizedProjectRoot
	);
}

function isExactProjectStateDirMatch(value: unknown): boolean {
	return (
		typeof value === "string" &&
		normalizePathText(value) === normalizedUiProjectStateDir
	);
}

function sessionEntryBelongsToProject(entry: Record<string, unknown>): boolean {
	if ("projectRoot" in entry && entry.projectRoot != null) {
		return isExactProjectRootMatch(entry.projectRoot);
	}

	if ("projectStateDir" in entry && entry.projectStateDir != null) {
		return isExactProjectStateDirMatch(entry.projectStateDir);
	}

	const locationValues = [
		entry.logPath,
		entry.promptPath,
		entry.worktreePath,
		entry.command,
		entry.cwd,
	]
		.filter((value): value is string => typeof value === "string")
		.map(normalizePathText);

	if (
		locationValues.some((value) =>
			knownForeignProjectFragments.some((fragment) => value.includes(fragment)),
		)
	) {
		return false;
	}

	if (locationValues.length > 0) {
		return locationValues.some((value) => value.includes(normalizedProjectRoot));
	}

	// Copied fixture rows with no dates or story context should not become
	// project analytics for a newly installed dashboard.
	const hasSessionContext =
		Boolean(entry.storyId) ||
		Boolean(entry.epicId) ||
		Boolean(entry.startedAt) ||
		Boolean(entry.start_date);
	return hasSessionContext;
}

export function getEpicIdFromStoryId(storyId: string | null): string | null {
	if (!storyId) {
		return null;
	}
	if (storyId.startsWith("epic-")) {
		return storyId;
	}
	const epicNum = Number(storyId.split("-")[0]);
	if (Number.isFinite(epicNum) && epicNum > 0) {
		return `epic-${epicNum}`;
	}
	return null;
}

export function inferSkillFromLogFilename(filename: string): string {
	if (filename.includes("bmad-help")) {
		return "bmad-help";
	}
	if (filename.includes("dev-story")) {
		return "bmad-dev-story";
	}
	if (filename.includes("code-review")) {
		return "bmad-code-review";
	}
	if (filename.includes("create-story")) {
		return "bmad-create-story";
	}
	if (filename.includes("sprint-status")) {
		return "bmad-sprint-status";
	}
	if (filename.includes("sprint-planning") || filename.includes("planning")) {
		return "bmad-sprint-planning";
	}
	if (filename.includes("retrospective")) {
		return "bmad-retrospective";
	}
	return filename;
}

export function inferStoryIdFromLogFilename(
	filename: string,
	sprintStoryIds: string[],
	analyticsOldStyleRegex: RegExp,
	analyticsEpicSessionRegex: RegExp,
): string | null {
	const epicMatch = filename.match(analyticsEpicSessionRegex);
	if (epicMatch) {
		return `epic-${epicMatch[1]}`;
	}

	const oldMatch = filename.match(analyticsOldStyleRegex);
	if (oldMatch) {
		const prefix = `${oldMatch[1]}-${oldMatch[2]}`;
		const full = sprintStoryIds.find((id) => id.startsWith(`${prefix}-`));
		return full || prefix;
	}

	return null;
}

function findStoryIdByPrefix(
	value: string,
	sprintStoryIds: string[],
): string | null {
	const normalized = value.trim().toLowerCase();
	if (!normalized) {
		return null;
	}
	const exact = sprintStoryIds.find((id) => id.toLowerCase() === normalized);
	if (exact) {
		return exact;
	}
	return (
		sprintStoryIds.find((id) => id.toLowerCase().startsWith(`${normalized}-`)) ?? null
	);
}

export function inferStoryIdFromText(
	text: string,
	sprintStoryIds: string[],
): string | null {
	if (sprintStoryIds.length === 0) {
		return null;
	}
	const fullIdMatch = text.match(/\b(\d+-\d+[a-z]*-[a-z0-9-]+)\b/i);
	if (fullIdMatch) {
		const storyId = findStoryIdByPrefix(fullIdMatch[1], sprintStoryIds);
		if (storyId) return storyId;
	}

	const ticketMatch = text.match(/(?:\bstory|\/bmad-(?:build(?:-auto)?|code-review|agent-po))\s+(\d+)\.(\d+[a-z]*)\b/i);
	if (ticketMatch) {
		return findStoryIdByPrefix(`${ticketMatch[1]}-${ticketMatch[2]}`, sprintStoryIds);
	}

	const slashSkillMatch = text.match(/\/bmad-(?:quick-dev|code-review|dev-story)\s+([^\r\n]+)/i);
	if (slashSkillMatch) {
		const candidate = slashSkillMatch[1].trim().split(/\s+/)[0];
		return findStoryIdByPrefix(candidate, sprintStoryIds);
	}

	return null;
}

function candidatePromptPaths(sessionId: string, storedPromptPath?: string | null): string[] {
	const paths = [storedPromptPath, path.join(runtimeLogsDir, `${sessionId}.prompt.txt`)].filter(
		(value): value is string => typeof value === "string" && value.length > 0,
	);
	return Array.from(new Set(paths));
}

async function inferStoryIdForSession(
	sessionId: string,
	sprintStoryIds: string[],
	storedPromptPath?: string | null,
	userMessages?: Array<{ text: string }>,
): Promise<string | null> {
	for (const userMessage of userMessages ?? []) {
		const inferred = inferStoryIdFromText(userMessage.text, sprintStoryIds);
		if (inferred) {
			return inferred;
		}
	}

	for (const promptPath of candidatePromptPaths(sessionId, storedPromptPath)) {
		if (!existsSync(promptPath)) {
			continue;
		}
		try {
			const promptContent = await readFile(promptPath, "utf8");
			const inferred = inferStoryIdFromText(promptContent, sprintStoryIds);
			if (inferred) {
				return inferred;
			}
		} catch {
			// ignore
		}
	}

	return null;
}

async function loadKnownStoryIds(): Promise<string[]> {
	const tree = await loadV7Tree();
	if (tree) return tree.epics.flatMap((epic) => epic.stories.map((story) => story.id));
	const seen = new Set<string>();

	const addStoryId = (storyId: string) => {
		if (storyId) {
			seen.add(storyId);
		}
	};

	try {
		const artifactFiles = await listArtifactFiles("implementation-artifacts");
		for (const storyId of artifactFiles
			.map((file) => path.posix.basename(file.relativePath))
			.filter((fileName) => /^\d+-\d+-.*\.md$/i.test(fileName))
			.map((fileName) => fileName.replace(/\.md$/i, ""))) {
			addStoryId(storyId);
		}
	} catch {
		// ignore
	}

	try {
		const planningFiles = await listArtifactFiles("planning-artifacts");
		const epicCandidates = planningFiles.filter((file) =>
			file.relativePath.toLowerCase().includes("epic"),
		);
		for (const file of epicCandidates) {
			const content = await readFile(file.absolutePath, "utf8");
			for (const line of content.split("\n")) {
				const storyMatch = line
					.trim()
					.match(/^###\s+Story\s+(\d+)\.(\d+):\s*(.+)$/i);
				if (!storyMatch) {
					continue;
				}
				const storyLabel = storyMatch[3]
					.toLowerCase()
					.replace(/[^a-z0-9\s-]/g, "")
					.trim()
					.replace(/\s+/g, "-")
					.replace(/-+/g, "-");
				addStoryId(`${storyMatch[1]}-${storyMatch[2]}-${storyLabel || "story"}`);
			}
		}
	} catch {
		// ignore
	}

	try {
		const sprintContent = await readFile(sprintStatusFile, "utf8");
		for (const storyId of sprintContent
			.split("\n")
			.map((line) => line.trim())
			.filter((line) => line.match(SPRINT_STORY_STATUS_REGEX))
			.map((line) => line.split(":")[0].trim())) {
			addStoryId(storyId);
		}
	} catch {
		// ignore
	}

	return Array.from(seen).sort((a, b) => a.localeCompare(b));
}

export async function parseRuntimeStateRobust(): Promise<RuntimeState | null> {
	if (!existsSync(runtimeStatePath)) {
		return null;
	}

	try {
		const raw = await readFile(runtimeStatePath, "utf8");
		return JSON.parse(raw) as RuntimeState;
	} catch {
		// Handle concatenated/malformed JSON — take first complete object
		try {
			const raw = await readFile(runtimeStatePath, "utf8");
			let depth = 0;
			let inString = false;
			let inEscape = false;
			let end = -1;

			for (let i = 0; i < raw.length; i += 1) {
				const ch = raw[i];
				if (inEscape) {
					inEscape = false;
					continue;
				}
				if (ch === "\\") {
					inEscape = true;
					continue;
				}
				if (ch === '"') {
					inString = !inString;
					continue;
				}
				if (inString) {
					continue;
				}
				if (ch === "{") {
					depth += 1;
				} else if (ch === "}") {
					depth -= 1;
					if (depth === 0) {
						end = i;
						break;
					}
				}
			}

			if (end === -1) {
				return null;
			}

			return JSON.parse(raw.slice(0, end + 1)) as RuntimeState;
		} catch {
			return null;
		}
	}
}

export async function readAnalyticsStore(): Promise<AnalyticsStore> {
	const candidatePath =
		[analyticsStorePath, ...legacyAnalyticsStorePaths].find((p) =>
			existsSync(p),
		) || null;
	if (!candidatePath) {
		return { sessions: {} };
	}
	try {
		const raw = await readFile(candidatePath, "utf8");
		const parsed = JSON.parse(raw) as {
			sessions: Record<string, Record<string, unknown>>;
			costing?: AnalyticsCostingData;
		};
		const normalized: Record<string, SessionAnalyticsData> = {};
		for (const [key, entry] of Object.entries(parsed.sessions ?? {})) {
			if (!sessionEntryBelongsToProject(entry)) {
				continue;
			}

			// Already in SessionAnalyticsData format (workflow sessions)
			if ("sessionId" in entry && "usage" in entry) {
				normalized[key] = entry as unknown as SessionAnalyticsData;
				continue;
			}
			// AgentSession format (copilot-cli sessions) — normalize
			const agentEntry = entry as unknown as AgentSession;
			const sessionId =
				agentEntry.session_id ||
				(entry as Record<string, string>).sessionId ||
				key;
			normalized[sessionId] = {
				sessionId,
				storyId: null,
				epicId: null,
				skill: agentEntry.agent || "general",
				model: agentEntry.model || "unknown",
				status: agentEntry.status || "completed",
				startedAt: agentEntry.start_date || "",
				endedAt: agentEntry.end_date || null,
				usage: {
					requests: agentEntry.premium_requests || 0,
					tokensIn: agentEntry.tokens?.input || 0,
					tokensOut: agentEntry.tokens?.output || 0,
					tokensCached: 0,
					tokensReasoning: 0,
					totalTokens: agentEntry.tokens?.total || 0,
				},
				projectRoot:
					typeof agentEntry.projectRoot === "string"
						? agentEntry.projectRoot
						: null,
				projectStateDir:
					typeof agentEntry.projectStateDir === "string"
						? agentEntry.projectStateDir
						: null,
				cwd: typeof agentEntry.cwd === "string" ? agentEntry.cwd : null,
			};
		}
		return { sessions: normalized, costing: parsed.costing };
	} catch {
		return { sessions: {} };
	}
}

export async function persistAnalyticsStore(store: AnalyticsStore): Promise<void> {
	await mkdir(path.dirname(analyticsStorePath), { recursive: true });
	await writeFile(
		analyticsStorePath,
		`${JSON.stringify(store, null, 2)}\n`,
		"utf8",
	);
}

export async function upsertAnalyticsSession(
	update: Partial<SessionAnalyticsData> & { sessionId: string },
): Promise<void> {
	const store = await readAnalyticsStore();
	const existing = store.sessions[update.sessionId] ?? {
		sessionId: update.sessionId,
		storyId: null,
		epicId: null,
		skill: "unknown",
		model: "unknown",
		status: "planned",
		startedAt: new Date().toISOString(),
		endedAt: null,
		usage: zeroUsage(),
		projectRoot,
		projectStateDir: uiProjectStateDir,
		cwd: projectRoot,
	};
	store.sessions[update.sessionId] = { ...existing, ...update };
	await persistAnalyticsStore(store);
}

export function analyticsToRuntimeSession(s: SessionAnalyticsData): RuntimeSession {
	return {
		id: s.sessionId,
		skill: s.skill,
		model: s.model,
		reasoningEffort: s.reasoningEffort ?? null,
		storyId: s.storyId,
		status: s.status,
		startedAt: s.startedAt,
		endedAt: s.endedAt ?? null,
		command: s.command ?? "",
		promptPath: s.promptPath ?? "",
		logPath: s.logPath ?? "",
		worktreePath: s.worktreePath ?? null,
		exitCode: s.exitCode ?? null,
		error: s.error ?? null,
		userMessages: s.userMessages ?? [],
	};
}

export function sessionToAnalyticsUpdate(
	session: RuntimeSession,
): Partial<SessionAnalyticsData> & { sessionId: string } {
	return {
		sessionId: session.id,
		skill: session.skill,
		model: session.model,
		reasoningEffort: session.reasoningEffort ?? null,
		storyId: session.storyId,
		epicId: getEpicIdFromStoryId(session.storyId),
		status: session.status,
		startedAt: session.startedAt,
		endedAt: session.endedAt,
		logPath: session.logPath,
		promptPath: session.promptPath,
		command: session.command,
		worktreePath: session.worktreePath,
		projectRoot,
		projectStateDir: uiProjectStateDir,
		cwd: projectRoot,
		exitCode: session.exitCode,
		error: session.error,
		userMessages: session.userMessages,
	};
}

function candidateLogPaths(sessionId: string, storedLogPath?: string | null): string[] {
	const paths = [storedLogPath, path.join(runtimeLogsDir, `${sessionId}.log`)].filter(
		(value): value is string => typeof value === "string" && value.length > 0,
	);
	return Array.from(new Set(paths));
}

async function parseUsageForSessionLog(logPath: string): Promise<ReturnType<typeof zeroUsage>> {
	const eventsPath = localEventsPathFromLogPath(logPath);
	if (eventsPath && existsSync(eventsPath)) {
		try {
			const eventsContent = await readFile(eventsPath, "utf8");
			const usage = parseTokenUsageFromCodexEvents(eventsContent);
			if (usage.requests > 0 || usage.totalTokens > 0) {
				return usage;
			}
		} catch {
			// fall through to text log parsing
		}
	}

	const logContent = await readFile(logPath, "utf8");
	return parseTokenUsageFromLog(logContent);
}

export async function persistSessionAnalytics(session: RuntimeSession): Promise<void> {
	const logPath = candidateLogPaths(session.id, session.logPath).find((p) =>
		existsSync(p),
	);
	if (!logPath) return;
	try {
		const usage = await parseUsageForSessionLog(logPath);
		await upsertAnalyticsSession({
			...sessionToAnalyticsUpdate(session),
			usage,
		});
	} catch {
		// ignore — analytics persistence is best-effort
	}
}

export async function backfillAnalyticsStore(): Promise<void> {
	if (buildMode) {
		return;
	}
	const runtimeState = await parseRuntimeStateRobust();
	const allSessions = runtimeState?.sessions || [];
	const store = await readAnalyticsStore();
	let dirty = false;

	const sprintStoryIds = await loadKnownStoryIds();

	// Re-parse stored project-scoped logs when newer usage fields are missing.
	for (const existing of Object.values(store.sessions)) {
		if (typeof existing.usage.tokensReasoning === "number") {
			continue;
		}
		const logPath = candidateLogPaths(existing.sessionId, existing.logPath).find((p) =>
			existsSync(p),
		);
		if (!logPath) {
			continue;
		}
		try {
			const usage = await parseUsageForSessionLog(logPath);
			if (usage.requests === 0 && usage.totalTokens === 0) {
				continue;
			}
			existing.usage = usage;
			dirty = true;
		} catch {
			// ignore
		}
	}

	// Backfill sessions from runtime-state that have logs but no store entry
	for (const session of allSessions) {
		const existing = store.sessions[session.id];
		const logPath = candidateLogPaths(session.id, session.logPath).find((p) =>
			existsSync(p),
		);
		if (!logPath) {
			continue;
		}
		try {
			const usage = await parseUsageForSessionLog(logPath);
			const inferredStoryId =
				session.storyId ??
				existing?.storyId ??
				(await inferStoryIdForSession(
					session.id,
					sprintStoryIds,
					session.promptPath || existing?.promptPath,
					session.userMessages,
				));
			const inferredEpicId =
				existing?.epicId ?? getEpicIdFromStoryId(inferredStoryId);
			const hasChanged =
				!existing ||
				existing.usage.requests !== usage.requests ||
				existing.usage.totalTokens !== usage.totalTokens ||
				existing.usage.tokensIn !== usage.tokensIn ||
				existing.usage.tokensOut !== usage.tokensOut ||
				existing.usage.tokensCached !== usage.tokensCached ||
				(existing.usage.tokensReasoning ?? 0) !== usage.tokensReasoning ||
				existing.storyId !== inferredStoryId ||
				existing.epicId !== inferredEpicId;
			if (!hasChanged) {
				continue;
			}
			store.sessions[session.id] = {
				sessionId: session.id,
				storyId: inferredStoryId,
				epicId: inferredEpicId,
				skill: session.skill,
				model: session.model,
				reasoningEffort: session.reasoningEffort ?? null,
				status: session.status,
				startedAt: session.startedAt,
				endedAt: session.endedAt,
				usage,
				logPath: session.logPath,
				promptPath: session.promptPath,
				command: session.command,
				worktreePath: session.worktreePath,
				projectRoot,
				projectStateDir: uiProjectStateDir,
				cwd: projectRoot,
				exitCode: session.exitCode,
				error: session.error,
				userMessages: session.userMessages,
			};
			dirty = true;
		} catch {
			// ignore
		}
	}

	// Backfill orphaned log files not in runtime-state or store
	let logDirFiles: string[] = [];
	try {
		logDirFiles = await readdir(runtimeLogsDir);
	} catch {
		// ignore
	}

	const knownLogPaths = new Set(
		allSessions.map((s) => s.logPath).filter(Boolean),
	);

	const ANALYTICS_OLD_STYLE_SESSION_REGEX = /^(\d+)-(\d+)-(.+)$/;
	const ANALYTICS_EPIC_SESSION_REGEX = /^epic-(\d+)-(.+)$/;

	for (const filename of logDirFiles) {
		if (!filename.endsWith(".log")) {
			continue;
		}
		const logPath = path.join(runtimeLogsDir, filename);
		const sessionId = filename.slice(0, filename.length - 4);
		const existing = store.sessions[sessionId];
		const hasUsableSkill =
			typeof existing?.skill === "string" && !existing.skill.startsWith("workflow-");
		if (
			existing &&
			existing.usage.requests > 0 &&
			hasUsableSkill &&
			typeof existing.usage.tokensReasoning === "number"
		) {
			continue;
		}
		if (
			knownLogPaths.has(logPath) &&
			existing?.usage.requests &&
			existing.usage.requests > 0 &&
			typeof existing.usage.tokensReasoning === "number"
		) {
			continue;
		}
		try {
			const usage = await parseUsageForSessionLog(logPath);
			if (usage.requests === 0 && usage.totalTokens === 0) {
				continue;
			}
			const hasChanged =
				!existing ||
				existing.usage.requests !== usage.requests ||
				existing.usage.totalTokens !== usage.totalTokens ||
				existing.usage.tokensIn !== usage.tokensIn ||
				existing.usage.tokensOut !== usage.tokensOut ||
				existing.usage.tokensCached !== usage.tokensCached ||
				(existing.usage.tokensReasoning ?? 0) !== usage.tokensReasoning;
			const inferredPromptStoryId = await inferStoryIdForSession(
				sessionId,
				sprintStoryIds,
				existing?.promptPath,
				existing?.userMessages,
			);
			const storyId =
				existing?.storyId ??
				inferredPromptStoryId ??
				inferStoryIdFromLogFilename(
					sessionId,
					sprintStoryIds,
					ANALYTICS_OLD_STYLE_SESSION_REGEX,
					ANALYTICS_EPIC_SESSION_REGEX,
				);
			const epicId = existing?.epicId ?? getEpicIdFromStoryId(storyId);
			if (!hasChanged) {
				if (existing?.storyId === storyId && existing?.epicId === epicId) {
					continue;
				}
			}
			store.sessions[sessionId] = {
				...existing,
				sessionId,
				storyId: existing?.storyId ?? storyId,
				epicId,
				skill:
					existing?.skill && !existing.skill.startsWith("workflow-")
						? existing.skill
						: inferSkillFromLogFilename(sessionId),
				model: existing?.model ?? "unknown",
				status: existing?.status ?? "completed",
				startedAt: existing?.startedAt ?? "",
				endedAt: existing?.endedAt ?? null,
				usage,
				logPath,
				projectRoot: existing?.projectRoot ?? projectRoot,
				projectStateDir: existing?.projectStateDir ?? uiProjectStateDir,
				cwd: existing?.cwd ?? projectRoot,
			};
			dirty = true;
		} catch {
			// ignore
		}
	}

	if (dirty) {
		await persistAnalyticsStore(store);
	}
}
