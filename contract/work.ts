import type { CardChangeSource } from "./board.ts";

// `delivery` is the last message that the run sent to the bot.
export type Work = { readonly run: number; readonly delivery: number; readonly bot: { readonly id: number; readonly name: string; readonly isRemoved: boolean } };

export type RunMessage = "card" | "answer" | "reminder" | "check";

export type RunWorkView = { readonly kind: "command" | "subagent"; readonly name: string | null; readonly startedAtMilliseconds: number };

export type BotState =
  | { readonly kind: "waitsForBot"; readonly canCancel: boolean }
  | { readonly kind: "answerWaits" | "reminderWaits" }
  | { readonly kind: "notConfirmed"; readonly message: RunMessage }
  | { readonly kind: "working"; readonly sinceMilliseconds: number }
  | { readonly kind: "inBackground"; readonly works: readonly RunWorkView[]; readonly untilMilliseconds: number }
  // An answer carries the number of the question. While a newer result waits, the server refuses it. Without a text, the bot ended twice without a result.
  | { readonly kind: "needsUser"; readonly sinceMilliseconds: number; readonly question: number; readonly text: string | null; readonly hasNewerResult: boolean };

export type EndState = { readonly endedAtMilliseconds: number } & (
  | { readonly kind: "done" | "notFinished"; readonly result: string | null }
  | { readonly kind: "failed"; readonly reason: string }
  | { readonly kind: "interrupted"; readonly reason: string; readonly wasBotRemoved: boolean }
  | { readonly kind: "cancelledByCopy" }
  | { readonly kind: "closedByMove"; readonly text: string | null }
);

export type CardWork = Work & (BotState | EndState);

export type LineWork =
  | { readonly kind: "working"; readonly sinceMilliseconds: number }
  | { readonly kind: "inBackground"; readonly oldestWork: string | null }
  | { readonly kind: "done"; readonly result: string }
  | { readonly kind: Exclude<CardWork["kind"], "working" | "inBackground" | "done"> };

export type StartCardRequest = { readonly request: string; readonly version: number; readonly lastLine: { readonly source: CardChangeSource; readonly id: number }; readonly check: number | null; readonly missing: string | null };
export type CancelRunRequest = { readonly run: number };
export type AnswerRunRequest = { readonly request: string; readonly run: number; readonly question: number; readonly text: string };
