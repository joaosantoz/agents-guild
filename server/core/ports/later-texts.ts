import type { Work } from "./background.ts";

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
};

export type LaterText = { readonly turn: string; readonly text: string; readonly works: readonly Work[] };

export type Settled = { readonly delivery: number; readonly ended: readonly string[]; readonly later: LaterText | null };

export interface LaterTextStore {
  waiting(): readonly LaterWait[];
  settle(settled: Settled, nowMilliseconds: number): void;
}
