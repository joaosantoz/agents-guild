import type { Doing, WorkChange } from "./background.ts";
import type { OpenedStep, StepSought } from "./steps.ts";

// The agent refused to work because of its plan. Without a time, nobody knows when it accepts again.
export type UsageLimit = { readonly of: "account" | "model"; readonly model: string | null; readonly untilMilliseconds: number | null };

export type AnsweredPart = { readonly question: string; readonly answer: string | null };

// What a tool did, by its own fields. A path is as the agent wrote it.
export type Did =
  | { readonly kind: "ran"; readonly command: string }
  | { readonly kind: "read" | "edited" | "wrote" | "listed"; readonly path: string }
  | { readonly kind: "searched"; readonly words: string; readonly place: string | null }
  | { readonly kind: "opened"; readonly address: string }
  | { readonly kind: "searchedWeb"; readonly words: string };

// `enteredTurn` is of a text that the agent took in the middle of a turn. It doesn't begin another one.
export type Entry =
  | { readonly kind: "received"; readonly id: string; readonly atMilliseconds: number; readonly text: string; readonly isCommand?: true; readonly enteredTurn?: true }
  | { readonly kind: "reply"; readonly id: string; readonly atMilliseconds: number; readonly text: string }
  | { readonly kind: "step"; readonly id: string; readonly atMilliseconds: number; readonly title: string; readonly doing?: Doing; readonly did?: Did; readonly call?: string }
  // Only in a page. The result comes in a later line than its step, so the two meet by `call`.
  | { readonly kind: "stepFailed"; readonly id: string; readonly atMilliseconds: number; readonly call: string }
  // The end of works in the background, in a notice that begins a turn or that enters in the middle of one. Without works, nobody knows what it tells.
  | { readonly kind: "began"; readonly id: string; readonly atMilliseconds: number; readonly works?: readonly string[] }
  | { readonly kind: "notice"; readonly id: string; readonly atMilliseconds: number; readonly works?: readonly string[] }
  | { readonly kind: "receipt"; readonly id: string; readonly atMilliseconds: number; readonly receipt: string }
  | { readonly kind: "work"; readonly id: string; readonly atMilliseconds: number; readonly change: WorkChange }
  // The agent wrote what the user answered to its question, here or in the terminal. Only a page has it.
  | { readonly kind: "answered"; readonly id: string; readonly atMilliseconds: number; readonly parts: readonly AnsweredPart[] }
  | { readonly kind: "ended"; readonly id: string; readonly atMilliseconds: number; readonly how: "complete" | "interrupted" | "failed"; readonly reason: string | null; readonly isTemporary: boolean | "unknown"; readonly limit?: UsageLimit };

export type Reading = {
  readonly entries: readonly Entry[];
  readonly position: string;
  readonly startsAgain: boolean;
  readonly hasMore: boolean;
};

export type Found = {
  readonly conversation: string;
  readonly arrivedAtMilliseconds: number;
  readonly position: string;
};

// Of two at the same time, the first one of the list.
export const firstArrived = (found: readonly Found[]): Found | null => found.toSorted((one, other) => one.arrivedAtMilliseconds - other.arrivedAtMilliseconds)[0] ?? null;

// Where a message sent to an agent that works is. In the agent it can still enter the turn or begin the next one. `notKnown` proves nothing: the message may have arrived.
export type EarlyPlace = { readonly kind: "enteredTurn" | "beganTurn" | "waitsInAgent"; readonly atMilliseconds: number } | { readonly kind: "notKnown" };

export type Direction = "back" | "on";

export type Page = {
  readonly entries: readonly Entry[];
  readonly older: string | null;
  readonly newer: string;
  readonly hasNewer: boolean;
  readonly startsAgain: boolean;
};

export type PageLimits = { readonly characters: number; readonly scanned: number };

export const pageLimits: PageLimits = { characters: 150_000, scanned: 8 * 1024 * 1024 };

export type Sought = { readonly atMilliseconds: number } | { readonly mark: string };

function sizeOf(entry: Entry): number {
  if (entry.kind === "answered") return entry.parts.reduce((total, { question, answer }) => total + question.length + (answer?.length ?? 0), 500);
  if (entry.kind === "stepFailed") return entry.call.length;
  return entry.kind === "received" || entry.kind === "reply" ? 200 + entry.text.length : 500;
}

export function charactersOf(entries: readonly Entry[]): number {
  return entries.reduce((total, entry) => total + sizeOf(entry), 0);
}

export interface Conversations {
  // In the folder, and in the last conversation of the bot, which can be in the place of an older folder.
  find(folder: string, mark: string, sinceMilliseconds: number, last?: string | null): Promise<Found | null>;
  // Only for an agent whose conversation has the output of its commands.
  findReceipt?(folder: string, receipt: string, givenAtMilliseconds: number, last?: string | null): Promise<Found | null>;
  // It fails when nobody can know. What was found is kept, and an opening looks again.
  exists(folder: string, conversation: string, looksAgain?: boolean): Promise<boolean>;
  read(folder: string, conversation: string, position: string | null): Promise<Reading>;
  // Only for an agent that takes messages while it works. It reads to the end, from a position before the message was sent, and fails when it can't.
  earlyPlaceOf?(folder: string, conversation: string, mark: string, position: string | null): Promise<EarlyPlace>;
  readPage(folder: string, conversation: string, position: string | null, direction: Direction, limits?: PageLimits): Promise<Page>;
  // One step with its input and its result, for an agent whose files have them. "tooLarge" is a line that isn't read.
  readStep?(folder: string, conversation: string, sought: StepSought): Promise<OpenedStep | "notFound" | "tooLarge">;
  // The position of a page before the first entry from a time on, or before the message with a mark. Null is a mark that isn't there.
  positionOf(folder: string, conversation: string, sought: Sought): Promise<string | null>;
}

export function marksIn(text: string): readonly string[] {
  return [...text.matchAll(/<guild id="([^"]*)"/g)].map(([, mark = ""]) => mark);
}

export const receiptStart = "guild-receipt-";

const receiptForm = new RegExp(`(?<![\\w-])${receiptStart}([0-9a-f]{32})(?![\\w-])`, "g");

export function receiptsIn(text: string): readonly string[] {
  return [...text.matchAll(receiptForm)].map(([, receipt = ""]) => receipt);
}
