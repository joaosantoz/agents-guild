import type { NoteAction } from "../../contract/notes.ts";

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

export function noteActionOf({ kind, text, note, after }: Readonly<Record<string, unknown>>): NoteAction | null {
  if (kind === "listNotes") return after === null || isId(after) ? { kind, after } : null;
  if (kind === "addNote") return typeof text === "string" ? { kind, text } : null;
  if (kind === "listRemovedNotes") return { kind };
  if (!isId(note)) return null;
  if (kind === "editNote") return typeof text === "string" ? { kind, note, text } : null;
  return kind === "removeNote" || kind === "restoreNote" ? { kind, note } : null;
}
