import type { CardKey, CardView } from "../ports/board.ts";
import type { AnsweredRun, AnsweredToClose, AnswerToSend, AnswerView, OtherRun, QuestionView, ResultEffect, ResultKind, ResultStore, ResultToSave, ResultView, RunResult } from "../ports/results.ts";
import type { WorktreePlace } from "../ports/check-worktrees.ts";
import { withPlainLines } from "../text.ts";
import { type BotProblem, movedToDone, problemWithBot, problemWithLongText, type TextProblem } from "./board.ts";
import { isWaitOver, problemWithWait } from "./card-waits.ts";
import { answerText } from "./run-text.ts";

// The worktree that the bot says, before and after the server looked at it.
export type AskedWorktree = { readonly kind: "notLooked" | "own" } | ({ readonly kind: "worktree" } & WorktreePlace);

export type ResultRequest = { readonly card: number; readonly run: number; readonly kind: ResultKind; readonly text: string; readonly worktree?: AskedWorktree | null; readonly waitsFor?: number | null };

export type ResultRefusal = TextProblem | { readonly kind: "runEnded"; readonly openRun: OtherRun | null } | { readonly kind: "notYourRun" | "runInCheck" | "noOpenMessage" | "worktreeNotAllowed" | "worktreeOnlyWithDone" | "cardOnlyWithWaiting" | "waitsForItself" | "waitedNotFound" | "waitedIsDone" | "waitsForTooMany" | "waitsInCircle" } | { readonly kind: "lookAtWorktree"; readonly base: string };

export type AnswerRequest = { readonly request: string; readonly question: number; readonly text: string };

export type AnswerRefusal = TextProblem | BotProblem | { readonly kind: "questionClosed" | "resultWaits" };

function problemWithWorktree(worktree: AskedWorktree, kind: ResultKind, base: string | null): ResultRefusal | null {
  if (base === null) return { kind: "worktreeNotAllowed" };
  if (kind !== "done") return { kind: "worktreeOnlyWithDone" };
  return worktree.kind === "notLooked" ? { kind: "lookAtWorktree", base } : null;
}

const waitRefusals = { itself: "waitsForItself", waitedNotFound: "waitedNotFound", tooMany: "waitsForTooMany", circle: "waitsInCircle" } as const;

function problemWithNamedWait(wait: ResultView["wait"], kind: ResultKind): ResultRefusal | null {
  if (kind !== "waiting") return { kind: "cardOnlyWithWaiting" };
  if (!wait) return { kind: "waitedNotFound" };
  const problem = problemWithWait(wait);
  if (problem) return { kind: waitRefusals[problem] };
  return isWaitOver(wait) ? { kind: "waitedIsDone" } : null;
}

export function decideResult({ bot, openDelivery, run, wait }: ResultView, { card, kind, text, worktree = null, waitsFor = null }: Omit<ResultRequest, "run">, hasReceipts: boolean): ResultToSave | ResultRefusal {
  if (!run || run.bot !== bot || run.card !== card || !run.wasSent) return { kind: "notYourRun" };
  if (run.hasEnded) return { kind: "runEnded", openRun: run.openRun };
  if (run.isInCheck) return { kind: "runInCheck" };
  if (!hasReceipts && openDelivery === null) return { kind: "noOpenMessage" };
  const problem = problemWithLongText("result", text) ?? (worktree && problemWithWorktree(worktree, kind, run.worktreeBase)) ?? (waitsFor === null ? null : problemWithNamedWait(wait, kind));
  return problem ?? { kind: "save", text: withPlainLines(text) };
}

// All that a result does is decided here, in the transaction that ends its turn.
export function effectOf({ kind, text }: RunResult, view: CardView | null): ResultEffect {
  const isInDoing = view?.card.place === "doing";
  if (kind === "needs user" && isInDoing) return { end: null, write: null };
  const end = { state: kind === "needs user" ? "not finished" : kind, text, by: "bot" } as const;
  if (kind !== "done" || !isInDoing) return { end, write: null };
  const check = view.run?.checkAtStart ?? null;
  if (check !== null) return { end: null, write: null, check };
  return { end, write: view.hasCheck ? null : movedToDone(view) };
}

export function decideAnswer({ run, question, hasNewResult, key, presenceOf }: AnswerView, { question: asked, text }: Pick<AnswerRequest, "question" | "text">, team: string): AnswerToSend | AnswerRefusal {
  if (!run.needsUser || question.number !== asked) return { kind: "questionClosed" };
  if (hasNewResult) return { kind: "resultWaits" };
  const problem = problemWithBot(run.bot, { presenceOf }) ?? problemWithLongText("answer", text);
  return problem ?? { kind: "send", text: answerText({ team, key, run: run.id, question: question.text, answer: withPlainLines(text), allowsWorktree: run.allowsWorktree }) };
}

export type AnsweredRefusal = { readonly kind: "runEnded"; readonly openRun: OtherRun | null } | { readonly kind: "notYourRun" } | { readonly kind: "notAsking" | "checkAsks" | "notWritten" | "resultGiven" } | { readonly kind: "alreadyClosed" };

// Only a message of the user that reached the bot after the question closes it, so neither a guess nor a message of another bot does.
export function decideAnswered({ bot, run, asks, turn, hasNewResult, wasAnsweredInThisTurn }: QuestionView, card: number): AnsweredToClose | AnsweredRefusal {
  if (!run || run.bot !== bot || run.card !== card || !run.wasSent) return { kind: "notYourRun" };
  if (run.hasEnded) return { kind: "runEnded", openRun: run.openRun };
  if (wasAnsweredInThisTurn) return { kind: "alreadyClosed" };
  if (asks !== "question") return { kind: asks === "check" ? "checkAsks" : "notAsking" };
  if (hasNewResult) return { kind: "resultGiven" };
  return turn === null ? { kind: "notWritten" } : { kind: "close", turn };
}

export type ResultsOptions = {
  readonly store: Pick<ResultStore, "giveResult" | "answerRun" | "closeAnswered">;
  readonly team: string;
  readonly hasReceipts: (agent: string) => boolean;
  readonly newReceipt: () => string;
  readonly now: () => number;
};

export function createResults({ store, team, hasReceipts, newReceipt, now }: ResultsOptions) {
  return {
    give: (session: number, { card, run, kind, text, worktree = null, waitsFor = null }: ResultRequest) => {
      const receipt = newReceipt();
      const given = store.giveResult({ session, card, run, kind, text, receipt, worktree: worktree?.kind === "worktree" ? { folder: worktree.folder, identity: worktree.identity } : null, waitsFor }, (view) => decideResult(view, { card, kind, text, worktree, waitsFor }, hasReceipts(view.agent)), now());
      return given.kind === "saved" ? { ...given, receipt } : given;
    },
    closeAnswered: (asked: AnsweredRun) => store.closeAnswered(asked, (view) => decideAnswered(view, asked.card), now()),
    answer: (key: CardKey, run: number, { request, ...asked }: AnswerRequest) => store.answerRun(key, run, request, (view) => decideAnswer(view, asked, team), now()),
  };
}
