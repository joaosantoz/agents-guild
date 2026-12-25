import { afterWork, type OpenWorks, type Work } from "../ports/background.ts";
import { type Entry, marksIn } from "../ports/conversations.ts";

export type Turn =
  | { readonly kind: "absent" }
  | { readonly kind: "open" }
  | { readonly kind: "finished"; readonly answer: string; readonly works?: readonly Work[] }
  | { readonly kind: "stopped" }
  | { readonly kind: "failed"; readonly reason: string | null; readonly isTemporary: boolean | "unknown" };

const marksOf = (entry: Entry) => (entry.kind === "received" ? marksIn(entry.text) : []);

function worksLeftIn(entries: readonly Entry[]): readonly Work[] {
  const left = entries.reduce<OpenWorks | null>((found, entry) => (found && entry.kind === "work" ? afterWork(found, entry.change) : found), { calls: [], works: [] });
  return left?.works.toSorted((one, other) => one.startedAtMilliseconds - other.startedAtMilliseconds) ?? [];
}

export function turnOf(entries: readonly Entry[], mark: string, endsBeforeTypedText = false): Turn {
  const start = entries.findIndex((entry) => marksOf(entry).includes(mark));
  if (start === -1) return { kind: "absent" };
  const firstEnd = entries.findIndex(({ kind }, index) => index > start && kind === "ended");
  const isTyped = (entry: Entry) => endsBeforeTypedText && entry.kind === "received" && !marksOf(entry).length;
  const beginsAnother = (entry: Entry, index: number) => firstEnd !== -1 && index > firstEnd && (entry.kind === "began" || isTyped(entry));
  const next = entries.findIndex((entry, index) => index > start && (beginsAnother(entry, index) || marksOf(entry).some((other) => other !== mark)));
  const part = entries.slice(start, next === -1 ? undefined : next);
  const end = part.findLastIndex(({ kind }) => kind === "ended");
  const ending = part[end];
  if (ending?.kind !== "ended") return { kind: "open" };
  if (ending.how === "interrupted") return { kind: "stopped" };
  if (ending.how === "failed") return { kind: "failed", reason: ending.reason, isTemporary: ending.isTemporary };
  const reply = part.slice(0, end).findLast((entry) => entry.kind === "reply");
  const works = worksLeftIn(part.slice(0, end));
  return { kind: "finished", answer: reply?.kind === "reply" ? reply.text : "", ...(works.length ? { works } : {}) };
}
