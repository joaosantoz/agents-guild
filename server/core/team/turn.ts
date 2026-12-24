import { type Entry, marksIn } from "../ports/conversations.ts";

export type Turn =
  | { readonly kind: "absent" }
  | { readonly kind: "open" }
  | { readonly kind: "finished"; readonly answer: string }
  | { readonly kind: "stopped" }
  | { readonly kind: "failed"; readonly reason: string | null; readonly isTemporary: boolean | "unknown" };

const marksOf = (entry: Entry) => (entry.kind === "received" ? marksIn(entry.text) : []);

export function turnOf(entries: readonly Entry[], mark: string): Turn {
  const start = entries.findIndex((entry) => marksOf(entry).includes(mark));
  if (start === -1) return { kind: "absent" };
  const next = entries.findIndex((entry, index) => index > start && marksOf(entry).some((other) => other !== mark));
  const part = entries.slice(start, next === -1 ? undefined : next);
  const end = part.findLastIndex(({ kind }) => kind === "ended");
  const ending = part[end];
  if (ending?.kind !== "ended") return { kind: "open" };
  if (ending.how === "interrupted") return { kind: "stopped" };
  if (ending.how === "failed") return { kind: "failed", reason: ending.reason, isTemporary: ending.isTemporary };
  const reply = part.slice(0, end).findLast((entry) => entry.kind === "reply");
  return { kind: "finished", answer: reply?.kind === "reply" ? reply.text : "" };
}
