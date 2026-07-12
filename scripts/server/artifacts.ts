import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { artifactsRoot } from "./paths.js";

export type PlanningArtifactKind = "prd" | "ux" | "architecture" | "epics";

export type ArtifactFile = {
  absolutePath: string;
  relativePath: string;
  modifiedAtMs: number;
};

export const planningArtifactsDir = path.join(
  artifactsRoot,
  "planning-artifacts",
);

function normalizeRelativePath(value: string): string {
  return value.split(path.sep).join("/");
}

async function walkArtifactFiles(
  dirPath: string,
  basePath: string,
  includeHidden: boolean,
): Promise<ArtifactFile[]> {
  const entries = await readdir(dirPath, { withFileTypes: true });
  const files: ArtifactFile[] = [];

  for (const entry of entries) {
    if (!includeHidden && entry.name.startsWith(".")) {
      continue;
    }

    const absolutePath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      files.push(
        ...(await walkArtifactFiles(absolutePath, basePath, includeHidden)),
      );
      continue;
    }

    if (!entry.isFile()) {
      continue;
    }

    const fileStat = await stat(absolutePath);
    files.push({
      absolutePath,
      relativePath: normalizeRelativePath(path.relative(basePath, absolutePath)),
      modifiedAtMs: fileStat.mtimeMs,
    });
  }

  return files;
}

export async function listArtifactFiles(
  artifactDirName: "planning-artifacts" | "implementation-artifacts",
): Promise<ArtifactFile[]> {
  const dirPath = path.join(artifactsRoot, artifactDirName);
  if (!existsSync(dirPath)) {
    return [];
  }

  return (await walkArtifactFiles(dirPath, dirPath, false)).sort((a, b) =>
    a.relativePath.localeCompare(b.relativePath),
  );
}

function scorePlanningArtifact(
  artifact: ArtifactFile,
  kind: PlanningArtifactKind,
): number {
  const relativePath = artifact.relativePath.toLowerCase();
  const fileName = path.posix.basename(relativePath).toLowerCase();
  const isTopLevel = !relativePath.includes("/");
  const isMarkdown = fileName.endsWith(".md");

  if (kind === "prd") {
    if (isTopLevel && fileName === "prd.md") return 100;
    if (relativePath.startsWith("prds/") && fileName === "prd.md") return 90;
    if (fileName === "prd.md") return 80;
    return 0;
  }

  if (kind === "architecture") {
    if (isTopLevel && fileName === "architecture.md") return 100;
    if (
      relativePath.startsWith("architecture/") &&
      fileName === "architecture-spine.md"
    ) {
      return 90;
    }
    if (isMarkdown && fileName.includes("architecture")) return 70;
    return 0;
  }

  if (kind === "ux") {
    if (isTopLevel && isMarkdown && fileName.includes("ux")) return 100;
    if (isMarkdown && fileName.includes("ux")) return 80;
    return 0;
  }

  if (kind === "epics") {
    if (isTopLevel && fileName === "epics.md") return 100;
    if (
      relativePath.startsWith("epics/") &&
      fileName === "epics-and-stories.md"
    ) {
      return 90;
    }
    if (isMarkdown && fileName.includes("epic")) return 70;
    return 0;
  }

  return 0;
}

export async function resolvePlanningArtifact(
  kind: PlanningArtifactKind,
): Promise<ArtifactFile | null> {
  const candidates = (await listArtifactFiles("planning-artifacts"))
    .map((artifact) => ({
      artifact,
      score: scorePlanningArtifact(artifact, kind),
    }))
    .filter((candidate) => candidate.score > 0)
    .sort((a, b) => {
      if (b.score !== a.score) {
        return b.score - a.score;
      }

      if (b.artifact.modifiedAtMs !== a.artifact.modifiedAtMs) {
        return b.artifact.modifiedAtMs - a.artifact.modifiedAtMs;
      }

      return a.artifact.relativePath.localeCompare(b.artifact.relativePath);
    });

  return candidates[0]?.artifact ?? null;
}

export async function readPlanningArtifact(
  kind: PlanningArtifactKind,
): Promise<{ artifact: ArtifactFile; content: string } | null> {
  const artifact = await resolvePlanningArtifact(kind);
  if (!artifact) {
    return null;
  }

  return {
    artifact,
    content: await readFile(artifact.absolutePath, "utf8"),
  };
}
