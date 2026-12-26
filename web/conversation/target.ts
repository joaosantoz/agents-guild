import type { ConversationEntry } from "../../contract/conversation.ts";

// `message` is for the conversation of the bot that sent it, and for a message whose delivery nobody knows.
export type Target = { readonly delivery: number | null; readonly what: "message" | "answer"; readonly message?: number };

const received: readonly ConversationEntry["kind"][] = ["message", "room", "typed"];

const isAt = (entry: ConversationEntry, { delivery, message }: Target): boolean => {
  if (entry.kind === "sent" || (delivery === null && entry.kind === "message")) return entry.message !== null && entry.message === message;
  return "delivery" in entry && entry.delivery === delivery;
};

// The text of an answer can end after a part that isn't the last one, so there the part has it only with what was received next.
export function isWholeIn(entries: readonly ConversationEntry[], target: Target, hasNewer: boolean): boolean {
  const start = entries.findLastIndex((entry) => isAt(entry, target));
  if (start === -1) return false;
  return !hasNewer || target.what === "message" || entries.some(({ kind }, index) => index > start && received.includes(kind));
}

export function entryOf(entries: readonly ConversationEntry[], target: Target): string | null {
  const start = entries.findLastIndex((entry) => isAt(entry, target));
  if (start === -1) return null;
  const next = entries.findIndex(({ kind }, index) => index > start && received.includes(kind));
  const answer = target.what === "answer" ? entries.slice(start, next === -1 ? undefined : next).findLast(({ kind }) => kind === "reply") : undefined;
  return (answer ?? entries[start])?.id ?? null;
}
