import { afterWork, type OpenWorks, type Work } from "../ports/background.ts";
import { type Entry, marksIn, type UsageLimit } from "../ports/conversations.ts";

export type Turn =
  | { readonly kind: "absent" }
  | { readonly kind: "open" }
  | { readonly kind: "finished"; readonly answer: string; readonly works?: readonly Work[] }
  | { readonly kind: "stopped" }
  | { readonly kind: "failed"; readonly reason: string | null; readonly isTemporary: boolean | "unknown"; readonly atMilliseconds?: number; readonly limit?: UsageLimit; readonly hasGoneOn?: true };

// `isPast` says that nothing written from now on can change how this turn ended.
export type ReceiptTurn = { readonly turn: Turn; readonly receipts: readonly string[]; readonly isPast: boolean };

const marksOf = (entry: Entry) => (entry.kind === "received" ? marksIn(entry.text) : []);

// A message that entered the turn is part of it. A turn that never ended can be a dead one, so the message is of the turn that began last. After an error, the turn is the same only if the agent went on by itself.
function isInside(entries: readonly Entry[], start: number, index: number, mark: string | null): boolean {
  const entry = entries[index];
  if (entry?.kind !== "received" || !entry.enteredTurn) return false;
  const before = entries.slice(start + 1, index);
  const isOfTurn = (other: Entry) => other.kind !== "received" || other.enteredTurn || other.isCommand || (mark !== null && marksOf(other).includes(mark));
  if (before.some((other) => other.kind === "began" || !isOfTurn(other))) return false;
  const end = before.findLastIndex(({ kind }) => kind === "ended");
  const ending = before[end];
  return ending?.kind !== "ended" || (ending.how === "failed" && hasWorked(before.slice(end + 1)));
}

const hasWorked = (part: readonly Entry[]): boolean => part.some(({ kind }) => kind === "reply" || kind === "step");

function worksLeftIn(entries: readonly Entry[]): readonly Work[] {
  const left = entries.reduce<OpenWorks | null>((found, entry) => (found && entry.kind === "work" ? afterWork(found, entry.change) : found), { calls: [], works: [] });
  return left?.works.toSorted((one, other) => one.startedAtMilliseconds - other.startedAtMilliseconds) ?? [];
}

// A header can also be a quote, in a text that the user typed. Only the mark of a message that began to be sent later is of another turn, and `isLater` tells which ones are.
export function turnOf(entries: readonly Entry[], mark: string, endsBeforeTypedText = false, isLater: (other: string) => boolean = () => true): Turn {
  const start = entries.findIndex((entry) => marksOf(entry).includes(mark));
  if (start === -1) return { kind: "absent" };
  const firstEnd = entries.findIndex(({ kind }, index) => index > start && kind === "ended");
  const isAfterAnswer = (index: number) => entries.slice(start, index).findLast((entry) => entry.kind === "ended")?.how === "complete";
  // After a stop, the same mark is the message that went back to the box and was sent again.
  const isTyped = (entry: Entry, index: number) => entry.kind === "received" && ((endsBeforeTypedText && !marksOf(entry).includes(mark)) || (marksOf(entry).length > 0 && isAfterAnswer(index)));
  const beginsAnother = (entry: Entry, index: number) => firstEnd !== -1 && index > firstEnd && (entry.kind === "began" || isTyped(entry, index));
  const next = entries.findIndex((entry, index) => index > start && !isInside(entries, start, index, mark) && (beginsAnother(entry, index) || marksOf(entry).some((other) => other !== mark && isLater(other))));
  return outcomeOf(entries.slice(start, next === -1 ? undefined : next));
}

export const allMarksIn = (entries: readonly Entry[]): readonly string[] => [...new Set(entries.flatMap(marksOf))];

export const otherMarksIn = (entries: readonly Entry[], mark: string): readonly string[] => allMarksIn(entries).filter((other) => other !== mark);

// Who began the turn doesn't matter, because the result names its run. A message of ours before the end leaves it open: the end that comes later can be of that message, in an agent that was opened again. Any other header is a quote, and `isLater` tells which ones aren't.
export function turnOfReceipt(entries: readonly Entry[], receipt: string, isLater: (mark: string) => boolean = () => true): ReceiptTurn {
  const start = entries.findIndex((entry) => entry.kind === "receipt" && entry.receipt === receipt);
  if (start === -1) return { turn: { kind: "absent" }, receipts: [], isPast: false };
  const firstEnd = entries.findIndex(({ kind }, index) => index > start && kind === "ended");
  const next = entries.findIndex((entry, index) => index > start && !isInside(entries, start, index, null) && (marksOf(entry).some(isLater) || (firstEnd !== -1 && index > firstEnd && (entry.kind === "began" || entry.kind === "received"))));
  const part = entries.slice(start, next === -1 ? undefined : next);
  const turn = outcomeOf(part);
  const isPast = next !== -1 && (turn.kind !== "open" || entries.slice(next).some(({ kind }) => kind === "ended"));
  return { turn, receipts: part.flatMap((entry) => (entry.kind === "receipt" ? [entry.receipt] : [])), isPast };
}

// Says if nobody wrote anything after the end of this turn.
export function isLastTurn(entries: readonly Entry[], mark: string): boolean {
  const start = entries.findIndex((entry) => marksOf(entry).includes(mark));
  const end = entries.findIndex(({ kind }, index) => index > start && kind === "ended");
  return start !== -1 && end !== -1 && !entries.slice(end).some(({ kind }) => kind === "received" || kind === "began");
}

export function outcomeOf(part: readonly Entry[]): Turn {
  const end = part.findLastIndex(({ kind }) => kind === "ended");
  const ending = part[end];
  if (ending?.kind !== "ended") return { kind: "open" };
  if (ending.how === "interrupted") return { kind: "stopped" };
  if (ending.how === "failed") {
    const { reason, isTemporary, atMilliseconds, limit } = ending;
    const hasGoneOn = hasWorked(part.slice(end + 1));
    return { kind: "failed", reason, isTemporary, ...(limit && { atMilliseconds, limit }), ...(hasGoneOn && { hasGoneOn }) };
  }
  const reply = part.slice(0, end).findLast((entry) => entry.kind === "reply");
  const works = worksLeftIn(part.slice(0, end));
  return { kind: "finished", answer: reply?.kind === "reply" ? reply.text : "", ...(works.length ? { works } : {}) };
}
