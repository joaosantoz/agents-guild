import type { StartView } from "./board.ts";
import type { LastOrder } from "./bot-orders.ts";

export const mostStartsInADay = 40;

// `hasBegun` is false for a wait for other cards that ended before the bot received anything.
export type EndedRun = { readonly state: string; readonly endedBy: string; readonly reason: string | null; readonly isStartedByUser: boolean; readonly hasBegun: boolean; readonly startChange: number | null };

// Of the bot that starts, in every card. Of the last starts, only as many as the limit, the newest first.
export type SavedStarts = { readonly openStarts: number; readonly lastStarts: readonly number[] };

// `waiting` of the open starts can still be cancelled. The others may already be in a terminal.
export type SavedPermissions = SavedStarts & { readonly isManager: boolean; readonly isStarter: boolean; readonly isOperator: boolean; readonly isOrganizer: boolean; readonly isModelChanger: boolean; readonly isRecorder: boolean; readonly lastOrder: LastOrder | null; readonly waiting: number };

export type StarterChange = { readonly kind: "changed"; readonly cancelled: number; readonly goesOn: number } | { readonly kind: "notFound" | "botBeingRemoved" };

export type BotStartView = StartView & SavedStarts & {
  readonly starter: number;
  readonly mayStart: boolean;
  // Of this card, the newest first.
  readonly endedRuns: readonly EndedRun[];
};
