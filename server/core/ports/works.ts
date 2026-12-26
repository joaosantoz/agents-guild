import type { Card } from "./board.ts";
import type { WaitedCard } from "./card-waits.ts";
import type { OldProcess, SavedCheckRun } from "./check-runs.ts";
import type { DeliveryState } from "./deliveries.ts";

export type RunPart = "card" | "answer" | "reminder" | "check";

// What the page shows of a message that the app wrote for a run of a card. The number and the title are the ones of now.
export type CardMessage = {
  readonly run: number;
  readonly project: number;
  readonly number: number;
  readonly title: string;
  readonly isRemoved: boolean;
  // The answer of the user to a question of the bot is a message as any other.
  readonly part: Exclude<RunPart, "answer">;
  // The app starts a card again when the ones that it waited for are done.
  readonly startedBy: { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly bot: number; readonly name: string };
};

export type RunState = "open" | "needs user" | "done" | "not finished" | "waiting" | "failed" | "interrupted" | "cancelled";

export type LastMessage = { readonly delivery: number; readonly part: RunPart; readonly state: DeliveryState; readonly session: number | null; readonly endedAtMilliseconds: number };

// The last message of the user to the bot after its question, or the one that it still has to read. In a room, only one that called the bot.
// "cut": it is in doubt, or its turn failed or was interrupted.
export type WrittenAfter = {
  readonly message: number;
  readonly atMilliseconds: number;
  readonly text: string;
  readonly room?: number;
  readonly thread?: number;
  readonly state: "waits" | "inTurn" | "notTheAnswer" | "cut";
};

// The last words of a bot that ended twice without a result, in the turn that ended last. The text is its beginning.
export type LastWords =
  | { readonly kind: "said"; readonly text: string; readonly atMilliseconds: number; readonly isCut: boolean }
  | { readonly kind: "nothing" }
  | { readonly kind: "notKnown" };

// The last run of a card that the user didn't cancel or start again, as the database has it.
export type SavedWork = {
  readonly card: number;
  readonly place: Card["place"];
  readonly run: number;
  readonly bot: { readonly id: number; readonly name: string; readonly isRemoved: boolean };
  readonly startedBy: { readonly id: number; readonly name: string } | null;
  readonly state: RunState;
  readonly canCancel: boolean;
  readonly result: string | null;
  readonly reason: string | null;
  readonly endedAtMilliseconds: number | null;
  readonly question: { readonly number: number; readonly text: string | null; readonly askedAtMilliseconds: number; readonly hasNewerResult: boolean; readonly written: WrittenAfter | null; readonly lastWords: LastWords | null };
  // The hour of the first message of the run.
  readonly startedAtMilliseconds: number;
  readonly receivedAtMilliseconds: number;
  // The first reminder that the bot set for itself after the last message of this open run.
  readonly comesBackAtMilliseconds: number | null;
  readonly hadCheckAtStart: boolean;
  readonly check: SavedCheckRun | null;
  // Null while the card waits for others, because no message was made yet.
  readonly last: LastMessage | null;
  readonly waitsFor: readonly WaitedCard[];
  // Only of a wait that the bot asked for in the run before.
  readonly waitsSinceMilliseconds: number | null;
  readonly changedAfterStart: boolean;
};

export interface WorkStore {
  works(of: { readonly project: number; readonly cards?: readonly number[] } | "open"): readonly SavedWork[];
  // Each of these runs that sent a message to the bot, also an older one, a cancelled one and one of a removed card.
  runs(bot: number, runs: readonly number[]): readonly SavedWork[];
  oldProcesses(): readonly OldProcess[];
  // The cards in Done that have a Check now.
  doneWithCheck(project: number): readonly number[];
}
