import type { Entry } from "../ports/conversations.ts";
import { outcomeOf, type Turn } from "./turn.ts";

export type LaterTurn = {
  readonly id: string;
  readonly works: readonly string[];
  readonly isOfAnswer: boolean;
  // A limit stopped this turn and every one after it, and no message entered any of them.
  readonly isAtLimit: boolean;
  readonly isLast: boolean;
  readonly turn: Turn;
};

const isOfAgent = ({ kind }: Entry) => kind === "reply" || kind === "step";

// A command of the terminal begins a turn only if the agent writes after it. After an end, the agent can go on by itself, and that is still the same turn.
function startsOf(entries: readonly Entry[]): readonly number[] {
  const starts: number[] = [];
  let isOpen = false;
  let command: number | null = null;
  entries.forEach((entry, index) => {
    if (entry.kind === "ended") isOpen = false;
    if (isOpen) return;
    if (entry.kind === "received" && entry.isCommand) command = index;
    const isMessage = entry.kind === "received" && !entry.isCommand;
    if (entry.kind !== "began" && !isMessage && !isOfAgent(entry)) return;
    if (!isOfAgent(entry)) starts.push(index);
    if (isOfAgent(entry) && command !== null) starts.push(command);
    isOpen = true;
    command = null;
  });
  return starts;
}

function laterTurnIn(part: readonly Entry[], works: readonly string[], isLast: boolean): LaterTurn | null {
  const end = part.findLastIndex(({ kind }) => kind === "ended");
  const inside = part.slice(0, end === -1 ? undefined : end);
  const [first] = part;
  const told = inside.flatMap((entry) => (entry.kind === "began" || entry.kind === "notice" ? [entry.works ?? null] : []));
  const own = works.filter((work) => told.some((keys) => keys?.includes(work)));
  if (!first || !own.length) return null;
  const isOfOthers = told.some((keys) => !keys?.every((key) => works.includes(key)));
  const hasMessage = inside.some(({ kind }) => kind === "received");
  return { id: first.id, works: own, isOfAnswer: !isOfOthers && !hasMessage, isAtLimit: false, isLast, turn: outcomeOf(part) };
}

function isStoppedByLimit(part: readonly Entry[]): boolean {
  const turn = outcomeOf(part);
  return turn.kind === "failed" && turn.limit !== undefined && !turn.hasGoneOn && !part.some(({ kind }) => kind === "received");
}

// The turns that were told the end of one of the works that an answer left. The text of a turn belongs to that answer only if nothing else entered the turn.
export function laterTurnsOf(entries: readonly Entry[], works: readonly string[]): readonly LaterTurn[] {
  const starts = startsOf(entries);
  const parts = starts.map((start, index) => entries.slice(start, starts[index + 1]));
  const firstAtLimit = parts.findLastIndex((part) => !isStoppedByLimit(part)) + 1;
  return parts.flatMap((part, index) => {
    const later = laterTurnIn(part, works, index === parts.length - 1);
    return later ? [{ ...later, isAtLimit: index >= firstAtLimit }] : [];
  });
}
