import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { parse } from "smol-toml";
import { projectRoot } from "./paths.js";

type TicketId = string | number;
type TicketEntry = {
  id: TicketId;
  type?: string;
  slug?: string;
  title: string;
  status?: string;
  description?: string;
  verify?: string;
  after?: TicketId[];
  v6_key?: string;
};
type TicketIndex = { epic?: TicketEntry[]; entry?: TicketEntry[] };
type CoreConfig = { core?: { active_initiative?: string; output_folder?: string } };
type TicketDocument = { path: string; content: string };

export type V7Story = {
  id: string;
  ref: string;
  title: string;
  status: string;
  planning: string;
  plan: TicketDocument | null;
  after: TicketId[];
};

export type V7Epic = {
  number: number;
  slug: string;
  title: string;
  description: string;
  status: string | null;
  retrospective: boolean;
  after: TicketId[];
  stories: V7Story[];
};

export type V7Project = { root: string; output: string; initiative: string | null };
export type V7Tree = V7Project & { epics: V7Epic[] };

function config(file: string): CoreConfig["core"] {
  return existsSync(file) ? (parse(readFileSync(file, "utf8")) as CoreConfig).core : undefined;
}

function within(root: string, ...parts: string[]): string {
  const candidate = path.resolve(root, ...parts);
  const relative = path.relative(root, candidate);
  if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("BMad ticket path is outside the tracked project.");
  }
  return candidate;
}

export function getV7Project(root = projectRoot): V7Project | null {
  const bmad = path.join(root, "_bmad");
  const hasMethod = [
    "_bmad/method/scripts/tickets.py",
    ".agents/skills/bmod-method/bmod.toml",
    ".claude/skills/bmod-method/bmod.toml",
    ".github/skills/bmod-method/bmod.toml",
  ].some((file) => existsSync(path.join(root, file)));
  const base = config(path.join(bmad, "config.toml"));
  const custom = config(path.join(bmad, "custom", "config.toml"));
  const user = config(path.join(bmad, "custom", "config.user.toml"));
  const core = { ...base, ...custom, ...user };
  if (!hasMethod && !core.active_initiative) return null;
  if (!core.active_initiative && existsSync(path.join(bmad, "_config", "manifest.yaml"))) return null;

  const output = within(root, (core.output_folder || "_bmad-output").replaceAll("{project-root}", root));
  const candidates = !core.active_initiative && existsSync(output)
    ? readdirSync(output, { withFileTypes: true }).filter((entry) =>
      entry.isDirectory() && entry.name.startsWith("initiative-") &&
      existsSync(path.join(output, entry.name, "tickets", "tickets.toml")),
    )
    : [];
  const active = core.active_initiative || (candidates.length === 1 ? candidates[0].name : null);
  return {
    root,
    output,
    initiative: active ? within(output, active) : null,
  };
}

async function optionalFile(file: string): Promise<string | null> {
  try {
    return await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function frontmatter(content: string | null, key: string): string | null {
  const header = content?.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)?.[1];
  const value = header?.match(new RegExp(`^${key}:\\s*(.+)$`, "m"))?.[1]?.trim();
  return value?.replace(/^["']|["']$/g, "") ?? null;
}

function slugify(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}

async function loadEpic(project: V7Project, folder: string, epic: TicketEntry): Promise<V7Epic> {
  const number = Number(epic.id);
  const slug = epic.slug || `epic-${slugify(epic.title)}`;
  const epicFolder = within(folder, slug);
  const tickets = path.join(epicFolder, "tickets");
  const [indexText, epicBody, files] = await Promise.all([
    optionalFile(path.join(tickets, "tickets.toml")),
    optionalFile(path.join(epicFolder, `${slug}.md`)),
    readdir(tickets).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    }),
  ]);
  const index = indexText ? (parse(indexText) as TicketIndex) : {};
  const documents = new Map((await Promise.all(files.filter((file) => /^story-.+\.md$/.test(file))
    .map(async (file) => [file, await optionalFile(path.join(tickets, file))] as const)))
    .filter((record): record is readonly [string, string] => record[1] !== null));
  const entries = [...(index.entry ?? [])];
  const indexedIds = new Set(entries.map((entry) => String(entry.id)));
  for (const [file, content] of documents) {
    if (file.endsWith("-plan.md")) continue;
    const id = frontmatter(content, "id");
    if (!id || indexedIds.has(id)) continue;
    const storySlug = file.slice("story-".length, -".md".length);
    const title = frontmatter(content, "title") ?? content.match(/^# (.+)$/m)?.[1] ?? storySlug;
    entries.push({ id, type: "story", slug: storySlug, title });
    indexedIds.add(id);
  }
  const stories: V7Story[] = [];
  for (const entry of entries) {
    if (entry.type && entry.type !== "story") continue;
    const entryId = String(entry.id);
    const ref = `${epic.id}.${entryId}`;
    const storySlug = (entry.slug || slugify(entry.title)).replace(/^story-/, "");
    const leaf = documents.get(`story-${storySlug}.md`) ??
      [...documents].find(([file, content]) =>
        !file.endsWith("-plan.md") && frontmatter(content, "id") === entryId,
      )?.[1];
    const namedPlan = `story-${storySlug}-plan.md`;
    const planEntry = documents.has(namedPlan) ? [namedPlan, documents.get(namedPlan)!] as const :
      [...documents].find(([file, content]) =>
        file.endsWith("-plan.md") && frontmatter(content, "ticket") === entryId,
      );
    const status = frontmatter(planEntry?.[1] ?? null, "status") ??
      frontmatter(leaf ?? null, "status") ?? entry.status ??
      (leaf && frontmatter(leaf, "refined") !== "false" ? "ready-for-dev" : "draft");
    if (status === "dropped") continue;
    const planning = leaf?.replace(/^---\r?\n[\s\S]*?\r?\n---\s*/, "") ??
      [entry.description, entry.verify && `## Verification\n\n${entry.verify}`].filter(Boolean).join("\n\n");
    stories.push({
      id: entry.v6_key || `${number}-${entryId}-${storySlug}`,
      ref,
      title: entry.title,
      status,
      planning: planning || planEntry?.[1] || "",
      plan: planEntry ? {
        path: path.relative(project.root, path.join(tickets, planEntry[0])),
        content: planEntry[1],
      } : null,
      after: entry.after ?? [],
    });
  }

  return {
    number,
    slug,
    title: epic.title,
    description: epicBody?.split(/^## /m).find((section) => section.startsWith("Description\n") ||
      section.startsWith("Description\r\n"))?.replace(/^Description\r?\n/, "").trim() || epic.description || "",
    status: frontmatter(epicBody, "status") ?? epic.status ?? null,
    retrospective: existsSync(path.join(epicFolder, `${slug}-retrospective.md`)),
    after: epic.after ?? [],
    stories,
  };
}

export async function loadV7Tree(project = getV7Project()): Promise<V7Tree | null> {
  if (!project) return null;
  if (!project.initiative) return { ...project, epics: [] };
  const folder = path.join(project.initiative, "tickets");
  const indexText = await optionalFile(path.join(folder, "tickets.toml"));
  const index = indexText ? (parse(indexText) as TicketIndex) : {};
  const epics = await Promise.all((index.epic ?? [])
    .filter((epic) => /^\d+$/.test(String(epic.id)))
    .map((epic) => loadEpic(project, folder, epic)));
  return { ...project, epics: epics.filter((epic) => epic.status !== "dropped") };
}

export function getV7Story(tree: V7Tree | null, storyId: string): V7Story | undefined {
  return tree?.epics.flatMap((epic) => epic.stories).find((story) => story.id === storyId);
}

export function v7StoryDependencies(tree: V7Tree | null): Record<string, string[]> {
  if (!tree) return {};
  const stories = tree.epics.flatMap((epic) => epic.stories);
  const ids = new Map(stories.map((story) => [story.ref, story.id]));
  const epics = new Map(tree.epics.map((epic) => [epic.slug, epic.stories]));
  return Object.fromEntries(stories.map((story) => [
    story.id,
    [...new Set(story.after.flatMap((dependency) => {
      const ref = String(dependency);
      const epic = epics.get(ref);
      if (epic) return epic.map((item) => item.id);
      const id = ids.get(ref.includes(".") ? ref : `${story.ref.split(".")[0]}.${ref}`);
      return id ? [id] : [];
    }))],
  ]));
}

export async function markV7Story(tree: V7Tree, story: V7Story, status: "in-review" | "done") {
  if (!tree.initiative || !story.plan) throw new Error("Create a build plan before changing review status.");
  const script = path.join(tree.root, "_bmad", "method", "scripts", "tickets.py");
  await promisify(execFile)("uv", [
    "run", script, "--project-root", tree.root, "mark", tree.initiative, story.ref, status,
  ], { cwd: tree.root, windowsHide: true, timeout: 30_000 });
}
