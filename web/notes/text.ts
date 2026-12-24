import type { CommandNote, SavedNoteAnswer } from "../../contract/notes.ts";
import type { BotView } from "../../contract/team.ts";
import { timeText } from "../team/queue-text.ts";

export const notReceivedText = "The bots don't receive these notes in their messages yet. A bot sees them only when it runs team note list.";

export function noteTitle({ author, createdAtMilliseconds }: CommandNote, now: number): string {
  const name = author.kind === "user" ? "You" : `${author.name}${author.isRemoved ? " (removed)" : ""}`;
  return `${name} · ${timeText(createdAtMilliseconds, now)}`;
}

export const savedText = ({ kind, note }: SavedNoteAnswer): string => (kind === "saved" ? `Note ${note} is saved.` : `Note ${note} already says this, so nothing was saved.`);

export const removalText = "No bot of this project can add this text again. You can.";

export function decisionText({ author }: CommandNote): string {
  return author.kind === "user" ? "It goes to the top of the list, with a new number." : `It becomes a note of yours, with a new number, and ${author.name} can't remove it anymore.`;
}

export const authorsKey = (bots: readonly BotView[], project: number): string => JSON.stringify(bots.filter((bot) => bot.project === project).map(({ id, name }) => [id, name]));
