import type { StartView } from "./board.ts";

export const mostStartsInADay = 20;

export type EndedRun = { readonly state: string; readonly endedBy: string; readonly reason: string | null; readonly isStartedByUser: boolean; readonly startChange: number | null };

export type BotStartView = StartView & {
  readonly starter: number;
  readonly mayStart: boolean;
  // Of this card, the newest first.
  readonly endedRuns: readonly EndedRun[];
  // Of the bot that starts, in every card.
  readonly openStarts: number;
  readonly lastStarts: readonly number[];
};
