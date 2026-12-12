import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import type { Plugin } from "vite";
import { getV7Story, loadV7Tree } from "./server/bmad-v7.js";
import { generateQualityConfigYaml } from "./server/analytics/index.js";
import {
	STORY_WORKFLOW_STEPS,
	analyticsToRuntimeSession,
	buildAnalyticsPayload,
	buildDocDetailPayload,
	buildDocsListPayload,
	buildOverviewPayload,
	buildSessionDetailPayload,
	buildWorkflowStepDetailPayload,
	deriveStoryStepStateFromStatus,
	readEpicsContent,
	fallbackSummary,
	findStoryMarkdown,
	getCompletedSessionSummary,
	getEpicMetadataFromMarkdown,
	getPlannedStoriesFromEpics,
	getStoryContentFromEpics,
	linksFile,
	markZombieAnalyticsSessionsFailed,
	parseSimpleYamlList,
	readAnalyticsStore,
	setBuildMode,
	upsertAnalyticsSession,
} from "./agent-server";

/**
 * Vite plugin that reads project data from _bmad-output and _bmad-ui at
 * build time and emits static JSON directly into dist/data/ — no intermediate
 * files on disk.
 */
function staticDataPlugin(): Plugin {
	return {
		name: "bmad-static-data",
		apply: "build",
		async generateBundle() {
			setBuildMode(true);

			const emit = (fileName: string, data: unknown) => {
				this.emitFile({
					type: "asset",
					fileName: `data/${fileName}`,
					source: JSON.stringify(data),
				});
			};

			// ── Overview ───────────────────────────────────────────
			const overview = await buildOverviewPayload();
			emit("overview.json", overview);

			// ── Analytics ──────────────────────────────────────────
			const analytics = await buildAnalyticsPayload();
			emit("analytics.json", analytics);
			emit("analytics/quality-config.json", generateQualityConfigYaml(analytics));

			// ── Epic details ───────────────────────────────────────
			const tree = await loadV7Tree();
			const epicsContent = tree ? "" : (await readEpicsContent()) ?? "";
			const analyticsStore = await readAnalyticsStore();
			const allAnalyticsSessions = Object.values(analyticsStore.sessions);

			for (const epic of overview.sprintOverview.epics) {
				const ticketEpic = tree?.epics.find((item) => item.number === epic.number);
				const epicMeta = ticketEpic
					? { name: ticketEpic.title, description: ticketEpic.description }
					: epicsContent
					? getEpicMetadataFromMarkdown(epicsContent, epic.number)
					: { name: "", description: "" };

				const stories = overview.sprintOverview.stories
					.filter((story) => Number(story.id.split("-")[0]) === epic.number)
					.sort((a, b) => (a.id > b.id ? 1 : -1));

				const plannedStories = ticketEpic ? ticketEpic.stories.map((story) => story.id) : epicsContent
					? getPlannedStoriesFromEpics(
							epicsContent,
							epic.number,
							overview.sprintOverview.stories,
						)
					: [];

				emit(`epic/epic-${epic.number}.json`, {
					epic: {
						id: epic.id,
						number: epic.number,
						name: epicMeta.name,
						description: epicMeta.description,
						status: epic.status,
						storyCount: epic.storyCount,
						plannedStoryCount: epic.plannedStoryCount,
						storiesToCreate: epic.storiesToCreate,
						byStoryStatus: epic.byStoryStatus,
					},
					stories,
					plannedStories,
					parseWarning: null,
				});
			}

			// ── Story details + previews ───────────────────────────
			for (const story of overview.sprintOverview.stories) {
				const ticket = getV7Story(tree, story.id);
				const markdown = tree ? ticket?.plan : await findStoryMarkdown(story.id);
				const sessions = allAnalyticsSessions
					.filter((s) => s.storyId === story.id)
					.filter((s) => s.status !== "planned")
					.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))
					.map(analyticsToRuntimeSession);

				emit(`story/${story.id}.json`, {
					...(tree ? { bmadVersion: 7 as const } : {}),
					story: {
						id: story.id,
						status: story.status,
						markdownPath: markdown?.path || null,
						markdownContent: markdown?.content || null,
					},
					steps: await Promise.all(
						STORY_WORKFLOW_STEPS.map(async (step) => {
							const state = tree ? story.steps[step.skill] : deriveStoryStepStateFromStatus(
								story.status,
								step.skill,
							);
							const generatedSummary = await getCompletedSessionSummary(
								allAnalyticsSessions,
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
					externalProcesses: [],
				});

				// Story preview
				let planningContent: { title: string; content: string } | null = null;
				if (ticket) {
					planningContent = { title: ticket.title, content: ticket.planning };
				} else if (epicsContent) {
					try {
						planningContent = getStoryContentFromEpics(epicsContent, story.id);
					} catch {
						// ignore
					}
				}

				const implMarkdown = markdown;
				emit(`story-preview/${story.id}.json`, {
					storyId: story.id,
					planning: planningContent
						? { title: planningContent.title, content: planningContent.content }
						: null,
					implementation: implMarkdown
						? { path: implMarkdown.path, content: implMarkdown.content }
						: null,
				});
			}

			// ── Links ─────────────────────────────────────────
			let links: Array<Record<string, string>> = [];
			if (existsSync(linksFile)) {
				const raw = await readFile(linksFile, "utf8");
				links = parseSimpleYamlList(raw, "links");
			}
			emit("links.json", { links });

			// ── Docs ──────────────────────────────────────────────
			const docsPayload = buildDocsListPayload();
			emit("docs.json", docsPayload);
			for (const doc of docsPayload.docs) {
				const detail = buildDocDetailPayload(doc.id);
				if (detail) {
					emit(`docs/${doc.id}.json`, detail);
				}
			}

			// ── Workflow step details ──────────────────────────────
			const workflowStepKeys = [
				["planning", "prd"],
				["planning", "ux"],
				["solutioning", "architecture"],
			] as const;
			for (const [phaseId, stepId] of workflowStepKeys) {
				try {
					const stepPayload = await buildWorkflowStepDetailPayload(
						phaseId,
						stepId,
					);
					if (stepPayload) {
						emit(`workflow-step/${phaseId}/${stepId}.json`, stepPayload);
					}
				} catch {
					// skip steps that can't be built
				}
			}

			// ── Session details ────────────────────────────────────
			for (const session of allAnalyticsSessions) {
				if (session.status === "planned") {
					continue;
				}
				try {
					const payload = await buildSessionDetailPayload(session.sessionId, { readAnalyticsStore, markZombiesFailed: markZombieAnalyticsSessionsFailed, upsertSession: upsertAnalyticsSession, analyticsToRuntimeSession });
					if (payload) {
						emit(`session/${session.sessionId}.json`, payload);
					}
				} catch {
					// skip sessions that can't be built
				}
			}
		},
	};
}

export { staticDataPlugin };
