import path from "node:path"
import { fileURLToPath } from "node:url"
import process from "node:process"

const __serverDirname =
  typeof __dirname !== "undefined"
    ? __dirname
    : fileURLToPath(new URL(".", import.meta.url))

const uiAppRoot = path.resolve(__serverDirname, "..", "..")
const defaultProjectRoot = path.resolve(uiAppRoot, "..")

export const projectRoot = path.resolve(process.env.BMAD_PROJECT_ROOT || defaultProjectRoot)
export const uiProjectStateDir = path.resolve(
  process.env.BMAD_UI_PROJECT_STATE_DIR || uiAppRoot,
)
export const artifactsRoot = path.join(projectRoot, "_bmad-output")
export const agentsDir = path.join(uiProjectStateDir, "agents")
export const sprintStatusFile = path.join(
  artifactsRoot,
  "implementation-artifacts",
  "sprint-status.yaml",
)
