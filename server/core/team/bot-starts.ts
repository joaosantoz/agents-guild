import { reasonTexts } from "../ports/deliveries.ts";
import type { StartToLetGo } from "../ports/runs.ts";
import type { BoardStore, Card, CardKey, RunStart } from "../ports/board.ts";
import { type BotStartView, type EndedRun, mostStartsInADay, type SavedStarts } from "../ports/bot-starts.ts";
import { problemWithBot } from "./board.ts";
import { valuesOf, written } from "./card-writes.ts";
import { stateOfWaited } from "./card-waits.ts";
import { problemWithCheckAtStart } from "./run-start.ts";
import { runText } from "./run-text.ts";

export const mostOpenStarts = 8;
export const mostFailuresInARow = 3;
export const mostWaitsInARow = 5;
const day = 24 * 60 * 60_000;

export type BotStartRequest = { readonly version: number; readonly check: number | null };

export type BotStartRefusal =
  | { readonly kind: "stale"; readonly card: Card }
  | { readonly kind: "botNotFound" | "botBeingRemoved"; readonly bot: number }
  | { readonly kind: "tooManyInADay"; readonly endsAtMilliseconds: number }
  | { readonly kind: "mayNotStart" | "tooManyOpen" | "tooManyFailures" | "tooManyWaits" | "onlyUserStarts" | "asksUser" | "alreadyStarted" | "alreadyDone" | "fixed" | "noBot" | "withoutApproval" | "changedAfterApproval" | "approvalTakenByUser" | "approvedByStarter" | "recordedByStarter" | "checkChanged" | "checkNotConfirmed" | "cardTooLong" };

const failures: readonly string[] = ["failed", "interrupted", "not finished"];

// A turn that the user stopped, or a wait that the user gave up, is saved as ended by the app.
const isEndedByUser = ({ endedBy, reason }: EndedRun): boolean => endedBy === "user" || [reasonTexts.stopped, reasonTexts.gaveUp].some((text) => reason === text || reason?.startsWith(`${text}: `));

// Only a run that is done, or a start of the user, begins the counts again. A wait isn't a failure, and a failure isn't a wait.
function countsInARow(runs: BotStartView["endedRuns"]): { readonly failures: number; readonly waits: number } {
  const cleared = runs.findIndex(({ state, isStartedByUser }) => state === "done" || isStartedByUser);
  const counted = (cleared === -1 ? runs : runs.slice(0, cleared + 1)).filter((run) => run.hasBegun && !isEndedByUser(run));
  return { failures: counted.filter(({ state }) => failures.includes(state)).length, waits: counted.filter(({ state }) => state === "waiting").length };
}

export const hasTooManyWaits = (runs: readonly EndedRun[]): boolean => countsInARow(runs).waits >= mostWaitsInARow;

// What the user stopped or put back in Backlog goes on only when the user says so.
function isOnlyForUser({ endedRuns, history }: BotStartView): boolean {
  if (endedRuns[0] && isEndedByUser(endedRuns[0])) return true;
  const move = history.findLast(({ field, author }) => field === "place" && author.kind === "user");
  return move?.value === "backlog" && !endedRuns.some(({ isStartedByUser, startChange }) => isStartedByUser && startChange !== null && startChange >= move.id);
}

function problemWithApproval({ card: { approval }, history, starter }: BotStartView): BotStartRefusal | null {
  if (!approval) return { kind: "withoutApproval" };
  if (approval.changedSince.length) return { kind: "changedAfterApproval" };
  if (approval.recorded?.recordedBy === starter) return { kind: "recordedByStarter" };
  if (approval.author.kind !== "bot") return null;
  if (approval.author.bot === starter) return { kind: "approvedByStarter" };
  const lastOfUser = history.findLast(({ field, author }) => field === "approval" && author.kind === "user");
  return lastOfUser?.value === null ? { kind: "approvalTakenByUser" } : null;
}

function problemWithCard(view: BotStartView): BotStartRefusal | null {
  const { card } = view;
  if (card.place === "done") return { kind: "alreadyDone" };
  if (card.isFixed) return { kind: "fixed" };
  if (isOnlyForUser(view)) return { kind: "onlyUserStarts" };
  const inARow = countsInARow(view.endedRuns);
  if (inARow.failures >= mostFailuresInARow) return { kind: "tooManyFailures" };
  return inARow.waits >= mostWaitsInARow ? { kind: "tooManyWaits" } : null;
}

// The page shows these numbers, and a start is refused by them. A start that is after now, because the clock went back, counts too.
export function startLimitsOf({ openStarts, lastStarts }: SavedStarts, nowMilliseconds: number) {
  const inADay = lastStarts.filter((startedAtMilliseconds) => startedAtMilliseconds + day > nowMilliseconds);
  const oldest = inADay[mostStartsInADay - 1];
  return { open: openStarts, mostOpen: mostOpenStarts, inADay: inADay.length, mostInADay: mostStartsInADay, nextStartAtMilliseconds: oldest === undefined ? null : oldest + day };
}

function problemWithLimits(starts: SavedStarts, nowMilliseconds: number): BotStartRefusal | null {
  const { open, mostOpen, nextStartAtMilliseconds } = startLimitsOf(starts, nowMilliseconds);
  if (open >= mostOpen) return { kind: "tooManyOpen" };
  return nextStartAtMilliseconds === null ? null : { kind: "tooManyInADay", endsAtMilliseconds: nextStartAtMilliseconds };
}

const whyNot: Readonly<Partial<Record<BotStartRefusal["kind"], string>>> = {
  mayNotStart: "the bot lost the permission",
  botBeingRemoved: "the bot that started it is being removed",
  alreadyDone: "the card is in Done",
  fixed: "the user fixed the card in its place",
  onlyUserStarts: "the user put the card back in Backlog",
  tooManyFailures: `the card failed ${mostFailuresInARow} times in a row`,
  tooManyWaits: `the card stopped ${mostWaitsInARow} times to wait without being done`,
  withoutApproval: "the card has no approval",
  changedAfterApproval: "the card changed after its approval",
  approvalTakenByUser: "the user took back the approval",
  approvedByStarter: "only the bot that started it approved it",
  recordedByStarter: "the bot that started it recorded its approval",
  tooManyOpen: `the bot has ${mostOpenStarts} open cards`,
  tooManyInADay: `the bot started ${mostStartsInADay} cards in the last 24 hours`,
};

const approvedTexts: readonly string[] = ["title", "details", "done_when"];

// The rules of the start, read again, without the Check: only the user changes it. The text of the message is the one of the start.
export function problemToLetGo({ view, startChange, nowMilliseconds }: StartToLetGo): string | null {
  const hasChanged = view.history.some(({ source, id, field }) => source === "change" && id > startChange && approvedTexts.includes(field));
  if (hasChanged) return "the card changed while it waited";
  const problem = view.mayStart ? (problemWithBot(view.starter, view) ?? problemWithCard(view) ?? problemWithApproval(view) ?? problemWithLimits(view, nowMilliseconds)) : ({ kind: "mayNotStart" } as const);
  return problem && (whyNot[problem.kind] ?? problem.kind);
}

export function decideBotStart(view: BotStartView, { version, check }: BotStartRequest, nowMilliseconds: number, identityOf: (folder: string) => string | null, team: string): RunStart | BotStartRefusal {
  const { card, history, nameOf, cardPrefix, column, nextRun, starter } = view;
  if (!view.mayStart) return { kind: "mayNotStart" };
  if (card.version !== version) return { kind: "stale", card };
  if (card.bot === null) return { kind: "noBot" };
  if (view.run) return { kind: view.run.needsUser || view.run.check === "needs user" ? "asksUser" : "alreadyStarted" };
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
  const waits = !view.waitsFor.every((waited) => stateOfWaited(waited).state === "done");
  const isMoving = !waits && card.place !== "doing";
  const write = written(card, isMoving ? [{ field: "place", previous: card.place, value: "doing" }] : [], {
    card: waits ? valuesOf(card) : { ...valuesOf(card), place: "doing" },
    order: isMoving ? [...column("doing").map(({ number }) => number), card.number] : null,
  });
  return { kind: "startRun", write, bot: card.bot, check, text, waits };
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
