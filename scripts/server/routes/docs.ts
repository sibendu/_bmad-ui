import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import type { IncomingMessage, ServerResponse } from "node:http"
import path from "node:path"
import { projectRoot } from "../paths.js"

export type DocListEntry = {
  id: string
  name: string
  path: string
  description: string
}

export type DocTreeNode = {
  name: string
  type: "file" | "folder"
  doc?: DocListEntry
  children?: DocTreeNode[]
}

type ConfiguredDocRoot = {
  folder: string
  fullPath: string
}

const DOCS_CONFIG_FILE = path.join(projectRoot, "bmad-ui.config.yaml")
const DEFAULT_DOC_FOLDERS = ["docs"]

const FIRST_HEADING_REGEX = /^#\s+(.+)$/m
const FIRST_PARAGRAPH_REGEX = /^(?!#|<!--|\[)([A-Za-z].{10,})/m
const DOC_FOLDERS_SECTION_REGEX =
  /^documentation\s*:\s*[\r\n]+(?:[ \t]+.*[\r\n]+)*?[ \t]+includeFolders\s*:\s*[\r\n]+((?:[ \t]+-\s*.+(?:[\r\n]+|$))+)/m
const DOC_FOLDER_ITEM_REGEX = /^[ \t]+-\s*(.+?)\s*$/gm

function slugToName(slug: string): string {
  return slug
    .split(/[-_]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ")
}

function extractTitleAndDescription(
  content: string,
  filename: string
): { name: string; description: string } {
  const headingMatch = FIRST_HEADING_REGEX.exec(content)
  const name = headingMatch ? headingMatch[1].trim() : slugToName(filename.replace(/\.md$/, ""))

  const paragraphMatch = FIRST_PARAGRAPH_REGEX.exec(
    content.slice(headingMatch ? headingMatch.index + headingMatch[0].length : 0)
  )
  const description = paragraphMatch ? paragraphMatch[1].trim() : ""

  return { name, description }
}

function scanDocsRecursive(dir: string, relativeBase: string): DocListEntry[] {
  const entries: DocListEntry[] = []
  if (!existsSync(dir)) return entries

  const items = readdirSync(dir).sort()
  for (const item of items) {
    const fullPath = path.join(dir, item)
    const stat = statSync(fullPath)

    if (stat.isDirectory()) {
      entries.push(...scanDocsRecursive(fullPath, `${relativeBase}/${item}`))
    } else if (item.endsWith(".md")) {
      const relativePath = `${relativeBase}/${item}`
      const id = relativePath.slice(1).replace(/\.md$/, "").replaceAll("/", "--")
      const content = readFileSync(fullPath, "utf8")
      const { name, description } = extractTitleAndDescription(content, item)
      entries.push({ id, name, path: relativePath.slice(1), description })
    }
  }

  return entries
}

function normalizeConfiguredFolder(folder: string): string | null {
  const cleaned = folder.trim().replace(/^['"]|['"]$/g, "").replaceAll("\\", "/").replace(/^\/+/, "")
  if (!cleaned || cleaned.includes("..")) return null
  return cleaned
}

function readConfiguredDocFolders(): string[] {
  if (!existsSync(DOCS_CONFIG_FILE)) {
    return DEFAULT_DOC_FOLDERS
  }

  const yaml = readFileSync(DOCS_CONFIG_FILE, "utf8")
  const sectionMatch = DOC_FOLDERS_SECTION_REGEX.exec(yaml)
  if (!sectionMatch) {
    return DEFAULT_DOC_FOLDERS
  }

  const folders: string[] = []
  for (const match of sectionMatch[1].matchAll(DOC_FOLDER_ITEM_REGEX)) {
    const normalized = normalizeConfiguredFolder(match[1])
    if (normalized) {
      folders.push(normalized)
    }
  }

  return folders.length > 0 ? [...new Set(folders)] : DEFAULT_DOC_FOLDERS
}

function buildFolderTree(dir: string): DocTreeNode[] {
  if (!existsSync(dir)) return []

  const children: DocTreeNode[] = []
  const items = readdirSync(dir).sort()
  for (const item of items) {
    const fullPath = path.join(dir, item)
    const stat = statSync(fullPath)

    if (stat.isDirectory()) {
      children.push({
        name: slugToName(item),
        type: "folder",
        children: buildFolderTree(fullPath),
      })
    }
  }

  return children
}

function attachDocsToTree(tree: DocTreeNode[], docs: DocListEntry[]): DocTreeNode[] {
  for (const doc of docs) {
    const parts = doc.path.split("/")

    if (parts.length === 1) {
      tree.push({ name: doc.name, type: "file", doc })
      continue
    }

    let currentLevel = tree
    for (let i = 0; i < parts.length - 1; i++) {
      const folderName = slugToName(parts[i])
      let folder = currentLevel.find((n) => n.type === "folder" && n.name === folderName)
      if (!folder) {
        folder = { name: folderName, type: "folder", children: [] }
        currentLevel.push(folder)
      }
      currentLevel = folder.children ?? []
    }

    const existingFile = currentLevel.find((n) => n.type === "file" && n.doc?.id === doc.id)
    if (!existingFile) {
      currentLevel.push({ name: doc.name, type: "file", doc })
    }
  }

  return tree
}

function buildTreeFromDocs(docs: DocListEntry[], configuredRoots: ConfiguredDocRoot[]): DocTreeNode[] {
  const root: DocTreeNode[] = []

  for (const configuredRoot of configuredRoots) {
    root.push({
      name: slugToName(configuredRoot.folder),
      type: "folder",
      children: buildFolderTree(configuredRoot.fullPath),
    })
  }

  return attachDocsToTree(root, docs)
}

export function buildDocsListPayload(): { docs: DocListEntry[]; tree: DocTreeNode[] } {
  const docs: DocListEntry[] = []
  const configuredRoots: ConfiguredDocRoot[] = []

  // README.md at project root
  const readmePath = path.join(projectRoot, "README.md")
  if (existsSync(readmePath)) {
    const content = readFileSync(readmePath, "utf8")
    const { name, description } = extractTitleAndDescription(content, "README.md")
    docs.push({ id: "README", name, path: "README.md", description })
  }

  for (const folder of readConfiguredDocFolders()) {
    const folderPath = path.join(projectRoot, folder)
    if (!existsSync(folderPath) || !statSync(folderPath).isDirectory()) {
      continue
    }
    configuredRoots.push({ folder, fullPath: folderPath })
    docs.push(...scanDocsRecursive(folderPath, `/${folder}`))
  }

  const tree = buildTreeFromDocs(docs, configuredRoots)
  return { docs, tree }
}

export function buildDocDetailPayload(
  docId: string
): { doc: DocListEntry; content: string } | null {
  const { docs } = buildDocsListPayload()
  const doc = docs.find((d) => d.id === docId)
  if (!doc) return null

  const fullPath = path.join(projectRoot, doc.path)
  if (!existsSync(fullPath)) return null

  const content = readFileSync(fullPath, "utf8")
  return { doc, content }
}

export async function handleDocsRoutes(
  requestUrl: URL,
  req: IncomingMessage,
  res: ServerResponse
): Promise<boolean> {
  // GET /api/docs — list all docs
  if (requestUrl.pathname === "/api/docs" && req.method === "GET") {
    try {
      const payload = buildDocsListPayload()
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify(payload))
    } catch (error) {
      res.writeHead(500, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ error: String(error) }))
    }
    return true
  }

  // GET /api/docs/:docId — single doc content
  const docDetailMatch = /^\/api\/docs\/([^/]+)$/.exec(requestUrl.pathname)
  if (docDetailMatch && req.method === "GET") {
    const docId = decodeURIComponent(docDetailMatch[1])
    try {
      const payload = buildDocDetailPayload(docId)
      if (!payload) {
        res.writeHead(404, { "Content-Type": "application/json" })
        res.end(JSON.stringify({ error: "document not found" }))
        return true
      }
      res.writeHead(200, { "Content-Type": "application/json" })
      res.end(JSON.stringify(payload))
    } catch (error) {
      res.writeHead(500, { "Content-Type": "application/json" })
      res.end(JSON.stringify({ error: String(error) }))
    }
    return true
  }

  return false
}
