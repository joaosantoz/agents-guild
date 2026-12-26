import type { CardKey } from "./board.ts";

export type CutRun = { readonly id: number; readonly card: CardKey; readonly version: number; readonly check: number | null };

// A turn that ended with the terminal of its bot, because the computer or hc stopped. `run` is the one of the card that this turn was doing.
export type CutTurn = { readonly bot: number; readonly delivery: number; readonly run: CutRun | null };

export type Crash = { readonly id: number; readonly sinceMilliseconds: number; readonly turns: readonly CutTurn[] };

export interface CrashStore {
  // The ones that the user didn't continue. One is left out while a turn that it cut has no end yet.
  open(): readonly Crash[];
  // `started` has the new run of each card, by the delivery that was cut. A crash that was already continued changes nothing.
  goOn(crash: number, text: string, spaceMilliseconds: number, started: ReadonlyMap<number, number>, nowMilliseconds: number): "continued" | "notFound" | "notSettled";
}
