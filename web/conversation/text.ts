import type { ConversationEntry } from "../../contract/conversation.ts";
import type { Conversation } from "./model.ts";

export type Shown = { readonly id: string; readonly from: string; readonly text: string; readonly cut: string | null; readonly atMilliseconds: number; readonly isReply: boolean };

const endings = { interrupted: "The turn was interrupted.", failed: "The turn failed." } as const;

function fromOf(kind: "message" | "room" | "typed" | "reply", botName: string): string {
  if (kind === "reply") return botName;
  if (kind === "typed") return "Typed in the terminal";
  return kind === "room" ? "From a room" : "Sent through the app";
}

export function shownOf(entry: ConversationEntry, botName: string): Shown | null {
  const { id, atMilliseconds } = entry;
  if (entry.kind === "step") return null;
  if (entry.kind === "ended") {
    if (entry.how === "complete") return null;
    const text = entry.reason ? `${endings[entry.how]} ${entry.reason}` : endings[entry.how];
    return { id, atMilliseconds, from: "", text, cut: null, isReply: false };
  }
  const cut = entry.cutFrom === null ? null : `Only the start is shown: the whole text has ${entry.cutFrom.toLocaleString("en")} characters.`;
  return { id, atMilliseconds, from: fromOf(entry.kind, botName), text: entry.text, cut, isReply: entry.kind === "reply" };
}

export function emptyText({ isLoaded, entries, newer, older, problem }: Conversation): string | null {
  if (!isLoaded) return "Reading the conversation…";
  if (entries.length || problem) return null;
  if (newer === null) return "This bot has no conversation to show.";
  return older === null ? "The conversation is empty." : "Nothing to show in the last part. Ask for what came before.";
}
