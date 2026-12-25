import type { BoardStore, Card, CardKey, RunStart } from "../ports/board.ts";
import { type BotStartView, type EndedRun, mostStartsInADay } from "../ports/bot-starts.ts";
import { reasonTexts } from "../ports/deliveries.ts";
import { problemWithBot, valuesOf, written } from "./board.ts";
import { stateOfWaited } from "./card-waits.ts";
import { problemWithCheckAtStart } from "./run-start.ts";
import { runText } from "./run-text.ts";

export const mostOpenStarts = 8;
export const mostFailuresInARow = 3;
const day = 24 * 60 * 60_000;

export type BotStartRequest = { readonly version: number; readonly check: number | null };

export type BotStartRefusal =
  | { readonly kind: "stale"; readonly card: Card }
  | { readonly kind: "botNotFound" | "botBeingRemoved"; readonly bot: number }
  | { readonly kind: "tooManyInADay"; readonly endsAtMilliseconds: number }
  | { readonly kind: "mayNotStart" | "tooManyOpen" | "tooManyFailures" | "onlyUserStarts" | "asksUser" | "alreadyStarted" | "alreadyDone" | "fixed" | "noBot" | "waitsForCards" | "withoutApproval" | "changedAfterApproval" | "approvalTakenByUser" | "approvedByStarter" | "checkChanged" | "checkNotConfirmed" | "cardTooLong" };

const failures: readonly string[] = ["failed", "interrupted", "not finished"];

// A turn that the user stopped, or a wait that the user gave up, is saved as ended by the app.
const isEndedByUser = ({ endedBy, reason }: EndedRun): boolean => endedBy === "user" || [reasonTexts.stopped, reasonTexts.gaveUp].some((text) => reason === text || reason?.startsWith(`${text}: `));

function failuresInARow(runs: BotStartView["endedRuns"]): number {
  const cleared = runs.findIndex(({ state, isStartedByUser }) => state === "done" || isStartedByUser);
  return (cleared === -1 ? runs : runs.slice(0, cleared + 1)).filter((run) => failures.includes(run.state) && !isEndedByUser(run)).length;
}

// What the user stopped or put back in Backlog goes on only when the user says so.
function isOnlyForUser({ endedRuns, history }: BotStartView): boolean {
  if (endedRuns[0] && isEndedByUser(endedRuns[0])) return true;
  const move = history.findLast(({ field, author }) => field === "place" && author.kind === "user");
  return move?.value === "backlog" && !endedRuns.some(({ isStartedByUser, startChange }) => isStartedByUser && startChange !== null && startChange >= move.id);
}

function problemWithApproval({ card: { approval }, history, starter }: BotStartView): BotStartRefusal | null {
  if (!approval) return { kind: "withoutApproval" };
  if (approval.changedSince.length) return { kind: "changedAfterApproval" };
  if (approval.author.kind !== "bot") return null;
  if (approval.author.bot === starter) return { kind: "approvedByStarter" };
  const lastOfUser = history.findLast(({ field, author }) => field === "approval" && author.kind === "user");
  return lastOfUser?.value === null ? { kind: "approvalTakenByUser" } : null;
}

function problemWithCard(view: BotStartView): BotStartRefusal | null {
  const { card, run, waitsFor } = view;
  if (run) return { kind: run.needsUser || run.check === "needs user" ? "asksUser" : "alreadyStarted" };
  if (card.place === "done") return { kind: "alreadyDone" };
  if (card.isFixed) return { kind: "fixed" };
  if (isOnlyForUser(view)) return { kind: "onlyUserStarts" };
  if (failuresInARow(view.endedRuns) >= mostFailuresInARow) return { kind: "tooManyFailures" };
  return waitsFor.every((waited) => stateOfWaited(waited).state === "done") ? null : { kind: "waitsForCards" };
}

// The starts are the newest first. One that is after now, because the clock went back, counts too.
function problemWithLimits({ openStarts, lastStarts }: BotStartView, nowMilliseconds: number): BotStartRefusal | null {
  if (openStarts >= mostOpenStarts) return { kind: "tooManyOpen" };
  const endsAtMilliseconds = (lastStarts[mostStartsInADay - 1] ?? -Infinity) + day;
  return endsAtMilliseconds > nowMilliseconds ? { kind: "tooManyInADay", endsAtMilliseconds } : null;
}

export function decideBotStart(view: BotStartView, { version, check }: BotStartRequest, nowMilliseconds: number, identityOf: (folder: string) => string | null, team: string): RunStart | BotStartRefusal {
  const { card, history, nameOf, cardPrefix, column, nextRun, starter } = view;
  if (!view.mayStart) return { kind: "mayNotStart" };
  if (card.version !== version) return { kind: "stale", card };
  if (card.bot === null) return { kind: "noBot" };
  const problem =
    problemWithBot(starter, view) ??
    problemWithBot(card.bot, view) ??
    problemWithCard(view) ??
    problemWithApproval(view) ??
    problemWithCheckAtStart(view.check, check, view.botFolder === null ? null : identityOf(view.botFolder)) ??
    problemWithLimits(view, nowMilliseconds);
  if (problem) return problem;

  const text = runText({ team, key: `${cardPrefix}-${card.number}`, run: nextRun, card, history, nameOf, lastCheck: view.lastCheck, allowsWorktree: view.check?.allowsWorktree ?? false, start: { starter, isItself: starter === card.bot, approvedBy: card.approval?.author ?? { kind: "app" } } });
  if (text === null) return { kind: "cardTooLong" };
  const isMoving = card.place !== "doing";
  const write = written(card, isMoving ? [{ field: "place", previous: card.place, value: "doing" }] : [], {
    card: { ...valuesOf(card), place: "doing" },
    order: isMoving ? [...column("doing").map(({ number }) => number), card.number] : null,
  });
  return { kind: "startRun", write, bot: card.bot, check, text, waits: false };
}

export type BotStarts = ReturnType<typeof createBotStarts>;

export function createBotStarts(store: Pick<BoardStore, "startRunAsBot">, now: () => number, identityOf: (folder: string) => string | null, team: string) {
  return {
    start: (starter: number, key: CardKey, request: BotStartRequest) => {
      const nowMilliseconds = now();
      return store.startRunAsBot<BotStartRefusal>(key, starter, (view) => decideBotStart(view, request, nowMilliseconds, identityOf, team), nowMilliseconds);
    },
  };
}
