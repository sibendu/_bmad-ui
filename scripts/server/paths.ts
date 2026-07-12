import { createHash } from "node:crypto"
import path from "node:path"
import { fileURLToPath } from "node:url"
import process from "node:process"

const __serverDirname =
  typeof __dirname !== "undefined"
    ? __dirname
    : fileURLToPath(new URL(".", import.meta.url))

const uiAppRoot = path.resolve(__serverDirname, "..", "..")
const defaultProjectRoot = path.resolve(uiAppRoot, "..")

function normalizeForStateKey(value: string): string {
  return path.resolve(value).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase()
}

function slugifyProjectRoot(value: string): string {
  const segments = normalizeForStateKey(value)
    .split("/")
    .filter(Boolean)
    .slice(-2)
    .join("-")
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")

  return segments || "project"
}

function buildProjectStateKey(value: string): string {
  const normalized = normalizeForStateKey(value)
  const hash = createHash("sha1").update(normalized).digest("hex").slice(0, 12)
  return `${slugifyProjectRoot(value)}-${hash}`
}

export const projectRoot = path.resolve(process.env.BMAD_PROJECT_ROOT || defaultProjectRoot)
export const uiProjectStateBaseDir = path.resolve(
  process.env.BMAD_UI_PROJECT_STATE_DIR || uiAppRoot,
)
export const projectStateKey = buildProjectStateKey(projectRoot)
export const uiProjectStateDir = path.join(
  uiProjectStateBaseDir,
  "projects",
  projectStateKey,
)
export const legacyUiProjectStateDir = uiProjectStateBaseDir
export const artifactsRoot = path.join(projectRoot, "_bmad-output")
export const agentsDir = path.join(uiProjectStateDir, "agents")
export const sprintStatusFile = path.join(
  artifactsRoot,
  "implementation-artifacts",
  "sprint-status.yaml",
)
