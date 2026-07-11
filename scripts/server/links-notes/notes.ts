import path from "node:path";
import { uiProjectStateDir } from "../paths.js";

export const notesFile = path.join(uiProjectStateDir, "artifacts", "notes.json");

export type NoteItem = {
  id: string;
  text: string;
  color: string;
  createdAt: string;
};
