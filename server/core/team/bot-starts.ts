import type { StartToLetGo } from "../ports/runs.ts";
import type { BoardStore, Card, CardKey, RunStart } from "../ports/board.ts";
import type { BotStartView, SavedStarts } from "../ports/bot-starts.ts";
import { problemWithBot } from "./board.ts";
import { valuesOf, written } from "./card-writes.ts";
import { stateOfWaited } from "./card-waits.ts";
import { failuresToSay, hasTooManyWaits, isEndedByUser, mostWaitsInARow } from "./run-counts.ts";
import { problemWithCheckAtStart } from "./run-start.ts";
import { runText } from "./run-text.ts";

export const mostOpenStarts = 8;

export type BotStartRequest = { readonly version: number; readonly check: number | null };

export type BotStartRefusal =
  | { readonly kind: "stale"; readonly card: Card }
  | { readonly kind: "botNotFound" | "botBeingRemoved" | "botArchived"; readonly bot: number }
  | { readonly kind: "mayNotStart" | "tooManyOpen" | "tooManyWaits" | "onlyUserStarts" | "asksUser" | "alreadyStarted" | "alreadyDone" | "fixed" | "noBot" | "withoutApproval" | "changedAfterApproval" | "approvalTakenByUser" | "approvedByStarter" | "recordedByStarter" | "checkChanged" | "checkNotConfirmed" | "cardTooLong" };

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
  return hasTooManyWaits(view.endedRuns) ? { kind: "tooManyWaits" } : null;
}

// The page shows these numbers, and a start is refused by them.
export const startLimitsOf = ({ openStarts }: SavedStarts) => ({ open: openStarts, mostOpen: mostOpenStarts });

function problemWithLimits(starts: SavedStarts): BotStartRefusal | null {
  const { open, mostOpen } = startLimitsOf(starts);
  return open >= mostOpen ? { kind: "tooManyOpen" } : null;
}

const whyNot: Readonly<Partial<Record<BotStartRefusal["kind"], string>>> = {
  mayNotStart: "the bot lost the permission",
  botBeingRemoved: "the bot that started it is being removed",
  alreadyDone: "the card is in Done",
  fixed: "the user fixed the card in its place",
  onlyUserStarts: "the user put the card back in Backlog",
  tooManyWaits: `the card stopped ${mostWaitsInARow} times to wait without being done`,
  withoutApproval: "the card has no approval",
  changedAfterApproval: "the card changed after its approval",
  approvalTakenByUser: "the user took back the approval",
  approvedByStarter: "only the bot that started it approved it",
  recordedByStarter: "the bot that started it recorded its approval",
  tooManyOpen: `the bot has ${mostOpenStarts} open cards`,
};

const approvedTexts: readonly string[] = ["title", "details", "done_when"];

// A bot that was archived meanwhile had started the card, and the start still holds.
function problemWithStarter(view: BotStartView): BotStartRefusal | null {
  const problem = problemWithBot(view.starter, view);
  return problem?.kind === "botArchived" ? null : problem;
}

// The rules of the start, read again, without the Check: only the user changes it. The text of the message is the one of the start.
export function problemToLetGo({ view, startChange }: StartToLetGo): string | null {
  const hasChanged = view.history.some(({ source, id, field }) => source === "change" && id > startChange && approvedTexts.includes(field));
  if (hasChanged) return "the card changed while it waited";
  const problem = view.mayStart ? (problemWithStarter(view) ?? problemWithCard(view) ?? problemWithApproval(view) ?? problemWithLimits(view)) : ({ kind: "mayNotStart" } as const);
  return problem && (whyNot[problem.kind] ?? problem.kind);
}

export function decideBotStart(view: BotStartView, { version, check }: BotStartRequest, identityOf: (folder: string) => string | null, team: string): RunStart | BotStartRefusal {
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
    problemWithLimits(view);
  if (problem) return problem;

  const text = runText({ team, key: `${cardPrefix}-${card.number}`, run: nextRun, card, history, nameOf, lastCheck: view.lastCheck, allowsWorktree: view.check?.allowsWorktree ?? false, start: { starter, isItself: starter === card.bot, approvedBy: card.approval?.author ?? { kind: "app" } }, failures: failuresToSay(view.endedRuns) });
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
    start: (starter: number, key: CardKey, request: BotStartRequest) => store.startRunAsBot<BotStartRefusal>(key, starter, (view) => decideBotStart(view, request, identityOf, team), now()),
  };
}
