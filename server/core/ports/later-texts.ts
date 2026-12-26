import type { Work } from "./background.ts";
import type { UsageLimit } from "./conversations.ts";

// The answer of a delivery that left works. `works` has all of them, and `open` the ones whose end still can bring a text.
export type LaterWait = {
  readonly delivery: number;
  readonly bot: number;
  readonly agent: string;
  readonly folder: string;
  readonly session: number;
  readonly isSessionOpen: boolean;
  readonly conversation: string | null;
  readonly mark: string;
  readonly sendingAtMilliseconds: number;
  readonly works: readonly string[];
  readonly open: readonly string[];
  readonly lastTurn: string | null;
  // The open works whose turn stopped at a limit and has a message to go on, and the ones whose message left the queue.
  readonly asked: readonly string[];
  readonly sent: readonly string[];
  // The present session of the bot is held by a Stop, or the user asked for one at this time.
  readonly isHeldByStop: boolean;
  readonly lastStopAtMilliseconds: number | null;
};

export type LaterText = { readonly turn: string; readonly text: string; readonly works: readonly Work[] };

export type Settled = { readonly delivery: number; readonly ended: readonly string[]; readonly later: LaterText | null };

// A later turn that a limit stopped. With `isOfAnswer`, its text belongs to the answer that left the works.
export type LimitedTurn = { readonly delivery: number; readonly turn: string; readonly works: readonly string[]; readonly isOfAnswer: boolean; readonly limit: UsageLimit; readonly refusedAtMilliseconds: number };

export interface LaterTextStore {
  waiting(): readonly LaterWait[];
  // A message to go on that still waits in the queue is cancelled.
  settle(settled: Settled, nowMilliseconds: number): void;
  // Saves the limit for the other bots, once. "over" means that an answer after this refusal proved that the limit ended.
  refused(turn: LimitedTurn): "saved" | "known" | "over";
  // One message for each turn. Says if something was saved: while another message or a run is open, it is that one that makes the bot go on.
  goOn(turn: LimitedTurn, text: string, nowMilliseconds: number): boolean;
}
