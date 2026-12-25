import type { CardKey, CardView } from "../ports/board.ts";
import type { AnswerToSend, AnswerView, ResultEffect, ResultKind, ResultStore, ResultToSave, ResultView, RunResult } from "../ports/results.ts";
import { withPlainLines } from "../text.ts";
import { type BotProblem, movedToDone, problemWithBot, problemWithLongText, type TextProblem } from "./board.ts";
import { answerText } from "./run-text.ts";

export type ResultRequest = { readonly card: number; readonly run: number; readonly kind: ResultKind; readonly text: string };

export type ResultRefusal = TextProblem | { readonly kind: "notYourRun" | "runEnded" | "runInCheck" | "noOpenMessage" };

export type AnswerRequest = { readonly request: string; readonly question: number; readonly text: string };

export type AnswerRefusal = TextProblem | BotProblem | { readonly kind: "questionClosed" | "resultWaits" };

export function decideResult({ bot, openDelivery, run }: ResultView, { card, text }: Pick<ResultRequest, "card" | "text">, hasReceipts: boolean): ResultToSave | ResultRefusal {
  if (!run || run.bot !== bot || run.card !== card || !run.wasSent) return { kind: "notYourRun" };
  if (run.hasEnded) return { kind: "runEnded" };
  if (run.isInCheck) return { kind: "runInCheck" };
  if (!hasReceipts && openDelivery === null) return { kind: "noOpenMessage" };
  return problemWithLongText("result", text) ?? { kind: "save", text: withPlainLines(text) };
}

// All that a result does is decided here, in the transaction that ends its turn.
export function effectOf({ kind, text }: RunResult, view: CardView | null): ResultEffect {
  const isInDoing = view?.card.place === "doing";
  if (kind === "needs user" && isInDoing) return { end: null, write: null };
  const end = { state: kind === "done" ? "done" : "not finished", text, by: "bot" } as const;
  if (kind !== "done" || !isInDoing) return { end, write: null };
  const check = view.run?.checkAtStart ?? null;
  if (check !== null) return { end: null, write: null, check };
  return { end, write: view.hasCheck ? null : movedToDone(view) };
}

export function decideAnswer({ run, question, hasNewResult, key, presenceOf }: AnswerView, { question: asked, text }: Pick<AnswerRequest, "question" | "text">, team: string): AnswerToSend | AnswerRefusal {
  if (!run.needsUser || question.number !== asked) return { kind: "questionClosed" };
  if (hasNewResult) return { kind: "resultWaits" };
  const problem = problemWithBot(run.bot, { presenceOf }) ?? problemWithLongText("answer", text);
  return problem ?? { kind: "send", text: answerText({ team, key, run: run.id, question: question.text, answer: withPlainLines(text) }) };
}

export type ResultsOptions = {
  readonly store: Pick<ResultStore, "giveResult" | "answerRun">;
  readonly team: string;
  readonly hasReceipts: (agent: string) => boolean;
  readonly newReceipt: () => string;
  readonly now: () => number;
};

export function createResults({ store, team, hasReceipts, newReceipt, now }: ResultsOptions) {
  return {
    give: (session: number, { card, run, kind, text }: ResultRequest) => {
      const receipt = newReceipt();
      const given = store.giveResult({ session, card, run, kind, text, receipt }, (view) => decideResult(view, { card, text }, hasReceipts(view.agent)), now());
      return given.kind === "saved" ? { ...given, receipt } : given;
    },
    answer: (key: CardKey, run: number, { request, ...asked }: AnswerRequest) => store.answerRun(key, run, request, (view) => decideAnswer(view, asked, team), now()),
  };
}
