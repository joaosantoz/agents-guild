import type { ConversationEntry } from "../../contract/conversation.ts";

export type Target = { readonly delivery: number; readonly what: "message" | "answer" };

const received: readonly ConversationEntry["kind"][] = ["message", "room", "typed"];

export const hasTarget = (entries: readonly ConversationEntry[], { delivery }: Target): boolean => entries.some((entry) => "delivery" in entry && entry.delivery === delivery);

export function entryOf(entries: readonly ConversationEntry[], { delivery, what }: Target): string | null {
  const start = entries.findLastIndex((entry) => "delivery" in entry && entry.delivery === delivery);
  if (start === -1) return null;
  const next = entries.findIndex(({ kind }, index) => index > start && received.includes(kind));
  const answer = what === "answer" ? entries.slice(start, next === -1 ? undefined : next).findLast(({ kind }) => kind === "reply") : undefined;
  return (answer ?? entries[start])?.id ?? null;
}
