import type { Card, CardKey, CardView, CardWrite } from "./board.ts";
import type { DeliveryState } from "./deliveries.ts";
import type { WorktreePlace } from "./check-worktrees.ts";
import type { NamedWait } from "./card-waits.ts";
import type { LastWords } from "./works.ts";
import type { GoOn, GoOnView, OpenRun, RunEnd } from "./runs.ts";

export const resultKinds = ["done", "not finished", "waiting", "needs user"] as const;

export type ResultKind = (typeof resultKinds)[number];

export type RunResult = { readonly kind: ResultKind; readonly text: string };

export type NewResult = RunResult & { readonly session: number; readonly card: number; readonly run: number; readonly receipt: string; readonly worktree: WorktreePlace | null; readonly waitsFor: number | null };

// `wasSent` is false while no message of the run left the queue, so its bot can't know its number yet.
// `worktreeBase` is the folder of the Check that the card had at the start, if the user allowed a worktree for it.
export type AskedRun = { readonly card: number; readonly bot: number; readonly hasEnded: boolean; readonly wasSent: boolean; readonly isInCheck: boolean; readonly worktreeBase: string | null; readonly openRun: OtherRun | null };

// When the asked run ended: the run of the same card and bot that is open now.
export type OtherRun = { readonly id: number; readonly wasSent: boolean; readonly isInCheck: boolean };

export type ResultView = { readonly bot: number; readonly agent: string; readonly openDelivery: number | null; readonly run: AskedRun | null; readonly wait: NamedWait | null };

type Refused = { readonly kind: string };

export type ResultToSave = { readonly kind: "save"; readonly text: string };

export type ResultWait = {
  readonly id: number;
  readonly run: number;
  readonly bot: number;
  readonly agent: string;
  readonly folder: string;
  readonly session: number;
  readonly isSessionOpen: boolean;
  readonly receipt: string;
  readonly givenAtMilliseconds: number;
  readonly delivery: { readonly id: number; readonly state: DeliveryState } | null;
};

export type Ending =
  | { readonly kind: "counted"; readonly answer: string | null }
  | { readonly kind: "replaced" }
  | { readonly kind: "dropped"; readonly reason: string };

// Without a card, the user removed it from the board.
export type ResultEffect = { readonly end: RunEnd | null; readonly write: CardWrite | null; readonly check?: number };

export type AnswerView = Pick<CardView, "presenceOf"> & {
  readonly run: Pick<OpenRun, "id" | "needsUser"> & { readonly bot: number; readonly allowsWorktree: boolean };
  // The number changes each time that the run needs the user. Without a text, the bot ended twice without a result.
  readonly question: { readonly number: number; readonly text: string | null };
  readonly hasNewResult: boolean;
  readonly key: string;
};

export type AnswerToSend = { readonly kind: "send"; readonly text: string };

// An open run whose last message ended well, and that has no result and no message on its way.
export type SilentRun = {
  readonly run: number;
  readonly key: string;
  readonly bot: number;
  readonly session: number;
  readonly delivery: number;
  // When the run began to work: the hour of its first message.
  readonly startedAtMilliseconds: number;
  readonly endedAtMilliseconds: number;
  // The user stopped a later turn of this wait, which no message began.
  readonly stopAskedAtMilliseconds: number | null;
  readonly wasReminded: boolean;
  readonly allowsWorktree: boolean;
  readonly agent: string;
  readonly folder: string;
  readonly conversation: string | null;
  readonly mark: string;
  // The ones of messages of other runs that this bot received after the last message of this run.
  readonly marksOfOthers: readonly string[];
};

// A run that needs the user because its bot ended without a result. The bot asked nothing.
export type SilentQuestion = Pick<SilentRun, "run" | "bot" | "session" | "startedAtMilliseconds" | "endedAtMilliseconds"> & {
  readonly question: number;
  readonly askedAtMilliseconds: number;
  // The bot is in the turn of a message of another run.
  readonly isOnOtherCard: boolean;
};

// What the server knows when a bot says that the user answered its question in the conversation.
// `turn` is the delivery that goes on with the run. It is null while no message of the user reached the bot after the question.
export type QuestionView = {
  readonly bot: number;
  readonly run: AskedRun | null;
  readonly asks: "question" | "check" | null;
  readonly turn: number | null;
  readonly hasNewResult: boolean;
  readonly wasAnsweredInThisTurn: boolean;
};

export type AnsweredToClose = { readonly kind: "close"; readonly turn: number };

export type AnsweredRun = { readonly session: number; readonly card: number; readonly run: number };

export type SilenceEffect = { readonly kind: "end"; readonly end: RunEnd } | { readonly kind: "ask"; readonly lastWords: LastWords } | { readonly kind: "remind"; readonly text: string } | { readonly kind: "lookAgain" };

export interface ResultStore {
  silentRuns(): readonly SilentRun[];
  silentQuestions(): readonly SilentQuestion[];
  // The run is open again, if this is still its question.
  takeBackQuestion(question: SilentQuestion, nowMilliseconds: number): void;
  endSilence(run: SilentRun, decide: (run: SilentRun, card: CardView | null) => SilenceEffect, nowMilliseconds: number): void;
  giveResult<Refusal extends Refused>(result: NewResult, decide: (view: ResultView) => ResultToSave | Refusal, nowMilliseconds: number): { readonly kind: "saved" } | { readonly kind: "sessionEnded" } | Refusal;
  closeAnswered<Refusal extends Refused>(asked: AnsweredRun, decide: (view: QuestionView) => AnsweredToClose | Refusal, nowMilliseconds: number): { readonly kind: "closed" } | { readonly kind: "sessionEnded" } | Refusal;
  waitingResults(): readonly ResultWait[];
  // Of these marks, the ones of messages that may have reached the bot after it gave this result.
  marksAfterResult(result: number, marks: readonly string[]): readonly string[];
  settleResult(result: number, ending: Ending, decide: (result: RunResult, card: CardView | null) => ResultEffect, goOn: (view: GoOnView) => GoOn | null, nowMilliseconds: number): void;
  answerRun<Refusal extends Refused>(key: CardKey, run: number, request: string, decide: (view: AnswerView) => AnswerToSend | Refusal, nowMilliseconds: number): { readonly kind: "answered"; readonly card: Card | null } | { readonly kind: "cardNotFound" | "runNotFound" | "requestReused" } | Refusal;
}
