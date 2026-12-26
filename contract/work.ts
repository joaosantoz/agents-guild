import type { CardChangeSource } from "./board.ts";

// `delivery` is the last message that the run sent to the bot, or null if it waited for other cards and sent none.
export type Work = { readonly run: number; readonly delivery: number | null; readonly bot: { readonly id: number; readonly name: string; readonly isRemoved: boolean }; readonly startedBy?: { readonly id: number; readonly name: string } };

export type RunMessage = "card" | "answer" | "reminder" | "check";

// A message that the app wrote for a run of a card: the card itself, the text that asks for the result (`reminder`), or the Check that failed. The answer of the user to a question of the bot is a message as any other, without this. The number and the title are the ones of now.
export type CardMessage = {
  // The run that the message is of. A card that is started again has another one.
  readonly run: number;
  readonly project: number;
  readonly number: number;
  readonly title: string;
  readonly isRemoved: boolean;
  readonly part: Exclude<RunMessage, "answer">;
  // "app": it started the card again, because the ones that it waited for are done.
  readonly startedBy: { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly bot: number; readonly name: string };
};

export type RunWorkView = { readonly kind: "command" | "subagent"; readonly name: string | null; readonly startedAtMilliseconds: number };

// The hour of the first reminder that holds the run. Absent in a turn of the bot, and when no reminder holds the run.
type ComesBack = { readonly comesBackAtMilliseconds?: number };

export type WrittenState = "waits" | "inTurn" | "notTheAnswer" | "cut";

// What the user wrote to the bot after its question: the last message, or the one that the bot still has to read. In a room, only one that called the bot. The text is its beginning.
// While it waits or is in its turn, the question needs nothing from the user. "notTheAnswer": the turn ended and the bot didn't say that it was the answer. "cut": it is in doubt, or its turn failed or was interrupted.
export type WrittenAfter = { readonly message: number; readonly atMilliseconds: number; readonly text: string; readonly room?: number; readonly thread?: number; readonly state: WrittenState };

// What the bot wrote last before it ended without a result. "nothing": it wrote nothing in that turn. "notReadable": the conversation couldn't be read then. With `isCut`, the text is only its start.
export type LastWords = { readonly kind: "written"; readonly text: string; readonly atMilliseconds: number; readonly isCut: boolean } | { readonly kind: "nothing" | "notReadable" };

export type BotState =
  | { readonly kind: "waitsForBot"; readonly canCancel: boolean }
  | { readonly kind: "answerWaits" | "reminderWaits" }
  | { readonly kind: "notConfirmed"; readonly message: RunMessage }
  | ({ readonly kind: "working"; readonly sinceMilliseconds: number } & ComesBack)
  | ({ readonly kind: "inBackground"; readonly works: readonly RunWorkView[]; readonly untilMilliseconds: number } & ComesBack)
  // An answer carries the number of the question. While a newer result waits, the server refuses it. Without a text, the bot ended twice without a result, and `lastWords` is there unless an older version saved it.
  | { readonly kind: "needsUser"; readonly sinceMilliseconds: number; readonly question: number; readonly text: string | null; readonly hasNewerResult: boolean; readonly written?: WrittenAfter; readonly lastWords?: LastWords };

export type EndState = { readonly endedAtMilliseconds: number } & (
  | { readonly kind: "done" | "notFinished"; readonly result: string | null }
  // The bot stopped to wait for what `result` says, since the end of the run. Nothing failed.
  | { readonly kind: "waiting"; readonly result: string }
  | { readonly kind: "failed"; readonly reason: string }
  // `wasStoppedByUser` is a Stop on the page, never an Esc in the terminal.
  | { readonly kind: "interrupted"; readonly reason: string; readonly wasBotRemoved: boolean; readonly wasStoppedByUser?: true }
  | { readonly kind: "cancelledByCopy" }
  // The text is the question that was open, or the result that the Check hadn't proved.
  | { readonly kind: "closedByMove"; readonly text: string | null }
);

export type CheckCommand = { readonly check: number; readonly command: string; readonly folder: string; readonly isWorktree: boolean };

export type CheckRun = CheckCommand & { readonly startedAtMilliseconds: number; readonly endedAtMilliseconds: number; readonly mayBeOpen: boolean; readonly output: string };

export type FailedRun = CheckRun & { readonly ending: { readonly kind: "exitCode"; readonly code: number } | { readonly kind: "signal"; readonly signal: number } | { readonly kind: "timeLimit" } };

export type NotRunReason =
  | { readonly kind: "folderNotFound" | "folderChanged" | "checkRemoved" | "checkNotConfirmed" | "notStarted" }
  | { readonly kind: "commandNotFound"; readonly path: string; readonly output: string; readonly mayBeOpen: boolean };

export type CheckState =
  | { readonly kind: "checkWaits"; readonly check: CheckCommand; readonly result: string }
  | { readonly kind: "oldCommandOpen"; readonly check: CheckCommand; readonly process: number; readonly result: string }
  | { readonly kind: "checking"; readonly check: CheckCommand & { readonly startedAtMilliseconds: number }; readonly limitMilliseconds: number; readonly result: string }
  | { readonly kind: "afterFailedCheck"; readonly failures: number; readonly mostFailures: number; readonly last: FailedRun; readonly now: BotState }
  | { readonly kind: "checkFailed"; readonly failures: number; readonly mostFailures: number; readonly wasRunByUser: boolean; readonly last: FailedRun; readonly result: string }
  | { readonly kind: "checkCut" | "checkStopped"; readonly endedAtMilliseconds: number; readonly check: CheckCommand; readonly mayBeOpen: boolean; readonly result: string }
  | { readonly kind: "checkDidNotRun"; readonly endedAtMilliseconds: number; readonly reason: NotRunReason; readonly worktree: string | null; readonly result: string }
  | { readonly kind: "donePassed"; readonly endedAtMilliseconds: number; readonly check: CheckRun; readonly result: string }
  | { readonly kind: "doneWithoutCheck"; readonly endedAtMilliseconds: number; readonly result: string };

export type WaitState =
  // `missing` aren't in Done. `toConfirm` were taken there by a bot, and need the user.
  // `sinceMilliseconds` is there when the bot stopped to wait.
  | { readonly kind: "waitsForCards"; readonly missing: readonly number[]; readonly toConfirm: readonly number[]; readonly changedAfterStart: boolean; readonly sinceMilliseconds?: number }
  | { readonly kind: "waitedCardRemoved"; readonly removed: readonly { readonly number: number; readonly title: string }[]; readonly changedAfterStart: boolean }
  | { readonly kind: "waitEnded"; readonly endedAtMilliseconds: number; readonly reason: EndedWaitReason };

export type EndedWaitReason = "botRemoved" | "botBeingRemoved" | "botChanged" | "approvalTaken" | "startNotAllowed" | "startTakenBack" | "waitNotSaved" | "notStarted";

export type CardWork = Work & (BotState | EndState | CheckState | WaitState);

type BotLine =
  | ({ readonly kind: "working"; readonly sinceMilliseconds: number } & ComesBack)
  | ({ readonly kind: "inBackground"; readonly oldestWork: string | null } & ComesBack)
  | { readonly kind: "needsUser"; readonly written?: WrittenState }
  | { readonly kind: Exclude<BotState["kind"], "working" | "inBackground" | "needsUser"> };

export type LineWork =
  | BotLine
  | { readonly kind: "done" | "donePassed"; readonly result: string }
  | { readonly kind: "waiting"; readonly sinceMilliseconds: number; readonly result: string }
  | { readonly kind: "checking"; readonly startedAtMilliseconds: number }
  | { readonly kind: "afterFailedCheck"; readonly now: BotLine }
  | { readonly kind: "waitsForCards"; readonly missing: readonly number[]; readonly toConfirm: readonly number[]; readonly sinceMilliseconds?: number }
  | { readonly kind: Exclude<CardWork["kind"], BotState["kind"] | "done" | "donePassed" | "waiting" | "checking" | "afterFailedCheck" | "waitsForCards"> };

export const mostRunsAsked = 50;

// The user started the card again, or cancelled this start. The board shows another run then, or none.
export type ReplacedRun = { readonly kind: "startedAgain" | "cancelled" };

// `endedAtMilliseconds` is absent while the run is open.
export type RunState = { readonly run: number; readonly work: LineWork | ReplacedRun; readonly endedAtMilliseconds?: number };

// The answer to GET /api/team/bots/ID/runs?runs=1,2. A run that isn't of this bot, or that sent it nothing, isn't there.
export type RunStatesAnswer = { readonly nowMilliseconds: number; readonly runs: readonly RunState[] };

export type StartCardRequest = { readonly request: string; readonly version: number; readonly lastLine: { readonly source: CardChangeSource; readonly id: number }; readonly check: number | null; readonly missing: string | null };
export type CancelRunRequest = { readonly run: number };
export type AnswerRunRequest = { readonly request: string; readonly run: number; readonly question: number; readonly text: string };
