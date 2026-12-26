import type { CardKey } from "./board.ts";

export type CutRun = { readonly id: number; readonly card: CardKey; readonly title: string; readonly version: number; readonly check: number | null };

// A turn that ended with the terminal of its bot, because the computer or hc stopped. `run` is the one of the card that this turn was doing.
export type CutTurn = { readonly bot: number; readonly delivery: number; readonly isOff: boolean; readonly run: CutRun | null; readonly message: CutMessage };

// The beginning of the text is enough for its first words. `bot` is null for the user and for the app.
export type CutMessage = { readonly author: "user" | "bot" | "app"; readonly bot: string | null; readonly text: string; readonly writtenAtMilliseconds: number };

export type Crash = { readonly id: number; readonly sinceMilliseconds: number; readonly turns: readonly CutTurn[] };

export interface CrashStore {
  // The ones that the user didn't close, with the turns that nothing continued yet.
  open(): readonly Crash[];
  // Takes each cut once. `started` has the new run of each card, by the delivery that was cut. Answers the deliveries that go on now.
  goOn(crash: number, cuts: readonly number[], textFor: (message: CutMessage) => string, spaceMilliseconds: number, started: ReadonlyMap<number, number>, nowMilliseconds: number): readonly number[];
  close(crash: number, nowMilliseconds: number): "closed" | "notFound";
}
