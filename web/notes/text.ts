import type { CommandNote, NoteAuthor, NoteChangeView, SavedNoteAnswer } from "../../contract/notes.ts";
import type { BotView } from "../../contract/team.ts";
import { timeText } from "../team/queue-text.ts";

export const receivedText = "Each bot receives these notes with its next message, and again when they change.";

const nameOf = (author: NoteAuthor): string => (author.kind === "user" ? "You" : `${author.name}${author.isRemoved ? " (removed)" : ""}`);

export function noteTitle({ author, editedBy, createdAtMilliseconds }: CommandNote, now: number): string {
  const editor = editedBy?.kind === "bot" ? `, edited by ${nameOf(editedBy)}` : "";
  return `${nameOf(author)}${editor} · ${timeText(createdAtMilliseconds, now)}`;
}

const doings: Readonly<Record<NoteChangeView["kind"], string>> = { edited: "edited", removed: "removed", restored: "brought back" };

export const changeTitle = ({ by, kind, note, decidedAs }: NoteChangeView): string =>
  decidedAs === undefined ? `${nameOf(by)} ${doings[kind]} note ${note}` : `${nameOf(by)} made note ${note} a decision. It is note ${decidedAs} now.`;

export const savedText = ({ kind, note }: SavedNoteAnswer): string => (kind === "saved" ? `Note ${note} is saved.` : `Note ${note} already says this, so nothing was saved.`);

export const alreadyText = (note: number): string => `Note ${note} already says this, so nothing was changed.`;

// A note that is out of the list has its removal as its newest change. One that became a decision was not lost.
export function removalsToUndo(changes: readonly NoteChangeView[]): ReadonlySet<number> {
  const newest = new Map(changes.toReversed().map((change) => [change.note, change]));
  return new Set([...newest.values()].filter(({ kind, decidedAs }) => kind === "removed" && decidedAs === undefined).map(({ id }) => id));
}

export const removalText = "No bot of this project can add this text again. You can.";

export function decisionText({ author }: CommandNote): string {
  return author.kind === "user" ? "It goes to the top of the list, with a new number." : `It becomes a note of yours, with a new number, and ${author.name} can't remove it anymore.`;
}

export const authorsKey = (bots: readonly BotView[], project: number): string => JSON.stringify(bots.filter((bot) => bot.project === project).map(({ id, name }) => [id, name]));
