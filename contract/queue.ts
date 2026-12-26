import type { SentReminder } from "./reminders.ts";
import type { CardMessage } from "./work.ts";
import type { NewFile, ShownFile } from "./attached-files.ts";
import type { ShownImage } from "./images.ts";

export type WaitReason =
  | { readonly kind: "paused" | "botOff" | "botStarting" | "inAnotherTurn" | "working" | "questionOpen" | "unknownStatus" | "twoFailedTurns" | "inLine" }
  | { readonly kind: "boxMayHaveText"; readonly because: BoxHeld }
  | { readonly kind: "terminal"; readonly because: "unreachable" | "notStartedAsAgent" | "ownedByAnotherServer" | "outlivesItsProgram" | "programNotRunning" | "unknown" | "anotherTerminal" }
  | { readonly kind: "tooEarly" | "limitOfPair"; readonly untilMilliseconds: number }
  // The hour of the limit, or null when only the turn to go on is missing.
  | { readonly kind: "limit"; readonly untilMilliseconds: number | null; readonly nextAtMilliseconds: number }
  | { readonly kind: "pairHeld"; readonly sinceMilliseconds: number }
  | { readonly kind: "waitsTurn"; readonly for: number; readonly untilMilliseconds: number | null }
  // The hour when the queue goes on without the change, or null after its first step.
  | { readonly kind: "modelChange"; readonly untilMilliseconds: number | null };

export type BoxHeld = "stopped" | "typed text" | "unconfirmed message";

export type WayOut = "cancel" | "newTerminal" | "sendAgain" | "tryNow" | "giveUp";

// A limit of the plan of the agent. `soon` is after its end, while the app lets the agent go on by itself first or the bots take turns.
export type LimitOfDelivery = {
  readonly of: "account" | "model";
  readonly model: string | null;
  readonly moment: "waits" | "soon" | "trying";
  readonly untilMilliseconds: number | null;
  readonly sinceMilliseconds: number;
  readonly triedAtMilliseconds: number | null;
};

export type LimitOfAgent = {
  readonly agent: string;
  readonly sinceMilliseconds: number;
  readonly untilMilliseconds: number | null;
  readonly nextTryAtMilliseconds: number | null;
  readonly hasEnded: boolean;
  readonly bots: readonly number[];
};

export type OpenDelivery = {
  readonly id: number;
  readonly message: number;
  readonly author: { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly bot: number; readonly name: string };
  readonly roomName: string | null;
  readonly text: string;
  // Absent when the message has none.
  readonly images?: readonly ShownImage[];
  readonly files?: readonly ShownFile[];
  readonly createdAtMilliseconds: number;
  readonly state: "waiting" | "sending" | "arrived" | "unconfirmed";
  readonly waitsBecause: WaitReason | null;
  readonly reason: string | null;
  readonly tries: number;
  readonly nextTryAtMilliseconds: number | null;
  readonly waysOut: readonly WayOut[];
  // Only while it waits: the message was already given to the agent, which works on another one. Null until the app knows that it entered that turn.
  readonly duringWork?: { readonly enteredAtMilliseconds: number | null };
  readonly limit?: LimitOfDelivery;
  readonly card?: number;
  // A reminder that the bot set for itself.
  readonly reminder?: SentReminder;
  // Absent when the app didn't write it for a card. `card` is only of a run that is open and can be cancelled here.
  readonly ofCard?: CardMessage;
};

export type HeldBox = {
  readonly because: BoxHeld;
  readonly address: string;
  readonly createdAtMilliseconds: number;
  readonly seen: string;
};

export type BotQueue = {
  readonly bot: number;
  readonly waiting: number;
  readonly deliveries: readonly OpenDelivery[];
  readonly box: HeldBox | null;
  readonly stoppedByFailures: StoppedByFailures | null;
  // The limit that stopped a turn that the bot began by itself. No delivery has it.
  readonly laterLimit?: LimitOfDelivery;
};

export type StoppedByFailures = { readonly lastFailureAtMilliseconds: number };

export type TeamPause = {
  readonly sinceMilliseconds: number;
  readonly because: "user" | "firstStart";
  readonly willGoOut: number;
};

export type QueueView = { readonly pause: TeamPause | null; readonly bots: readonly BotQueue[]; readonly limits?: readonly LimitOfAgent[] };

export type NewMessageRequest = { readonly request: string; readonly project: number; readonly to: readonly number[]; readonly text: string; readonly quoted?: number | null; readonly images?: readonly string[]; readonly files?: readonly NewFile[] };

export type SavedMessageAnswer = { readonly message: number };

export type ReleasePairRequest = { readonly other: number; readonly heldAtMilliseconds: number };

export type SendAgainRequest = { readonly mayArriveTwice: true };

export type SendAgainAnswer = { readonly kind: "called" | "joinedWaitingCall" };

export type EmptyBoxRequest = Pick<HeldBox, "address" | "createdAtMilliseconds" | "seen">;
