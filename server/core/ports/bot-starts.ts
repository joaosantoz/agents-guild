import type { StartView } from "./board.ts";

export const mostStartsInADay = 20;

// `hasBegun` is false for a wait for other cards that ended before the bot received anything.
export type EndedRun = { readonly state: string; readonly endedBy: string; readonly reason: string | null; readonly isStartedByUser: boolean; readonly hasBegun: boolean; readonly startChange: number | null };

export type BotStartView = StartView & {
  readonly starter: number;
  readonly mayStart: boolean;
  // Of this card, the newest first.
  readonly endedRuns: readonly EndedRun[];
  // Of the bot that starts, in every card.
  readonly openStarts: number;
  readonly lastStarts: readonly number[];
};
