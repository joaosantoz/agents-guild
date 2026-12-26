import type { ConversationEntry } from "../../contract/conversation.ts";

// `message` is for the conversation of the bot that sent it.
export type Target = { readonly delivery: number; readonly what: "message" | "answer"; readonly message?: number };

const received: readonly ConversationEntry["kind"][] = ["message", "room", "typed"];

const isAt = (entry: ConversationEntry, { delivery, message }: Target): boolean => (entry.kind === "sent" ? entry.message === message : "delivery" in entry && entry.delivery === delivery);

export const hasTarget = (entries: readonly ConversationEntry[], target: Target): boolean => entries.some((entry) => isAt(entry, target));

export function entryOf(entries: readonly ConversationEntry[], target: Target): string | null {
  const start = entries.findLastIndex((entry) => isAt(entry, target));
  if (start === -1) return null;
  const next = entries.findIndex(({ kind }, index) => index > start && received.includes(kind));
  const answer = target.what === "answer" ? entries.slice(start, next === -1 ? undefined : next).findLast(({ kind }) => kind === "reply") : undefined;
  return (answer ?? entries[start])?.id ?? null;
}
