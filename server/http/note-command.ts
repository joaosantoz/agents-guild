import type { NoteAction } from "../../contract/notes.ts";

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

export function noteActionOf({ kind, text, note, after }: Readonly<Record<string, unknown>>): NoteAction | null {
  if (kind === "listNotes") return after === null || isId(after) ? { kind, after } : null;
  if (kind === "addNote") return typeof text === "string" ? { kind, text } : null;
  return kind === "removeNote" && isId(note) ? { kind, note } : null;
}
