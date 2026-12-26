import { reasonTexts } from "../ports/deliveries.ts";
import { runReasons } from "../ports/runs.ts";
import type { LastMessage, SavedWork } from "../ports/works.ts";
import type { BackgroundView } from "./background.ts";
import { stateOfWaited } from "./card-waits.ts";
import { afterFailedCheck, type CheckSight, stateOfCheckRun } from "./check-work.ts";
import { longestWorkWait, worksOfRun } from "./reminders.ts";

export type ViewOfBackground = (bot: number, session: number | null) => BackgroundView;

type SentWork = SavedWork & { readonly last: LastMessage };

function openStateOf({ bot, state, canCancel, question, receivedAtMilliseconds, last }: SentWork, viewOf: ViewOfBackground) {
  const { part } = last;
  if (state === "needs user") return { kind: "needsUser", sinceMilliseconds: question.askedAtMilliseconds, question: question.number, text: question.text, hasNewerResult: question.hasNewerResult } as const;
  if (last.state === "waiting" && part === "card") return { kind: "waitsForBot", canCancel } as const;
  if (last.state === "waiting" && part === "answer") return { kind: "answerWaits" } as const;
  if (last.state === "waiting" && part === "check") return { kind: "waitsForBot", canCancel: false } as const;
  if (last.state === "waiting") return { kind: "reminderWaits" } as const;
  if (last.state === "unconfirmed") return { kind: "notConfirmed", message: part } as const;
  const works = last.state === "finished" ? worksOfRun(last, viewOf(bot.id, last.session)) : [];
  if (works.length) return { kind: "inBackground", works, untilMilliseconds: last.endedAtMilliseconds + longestWorkWait } as const;
  return { kind: "working", sinceMilliseconds: receivedAtMilliseconds } as const;
}

function stateWithCheck(saved: SentWork, viewOf: ViewOfBackground, sight: CheckSight) {
  const { check } = saved;
  if (check === null) return openStateOf(saved, viewOf);
  return check.wasReturned ? afterFailedCheck(check, openStateOf(saved, viewOf)) : stateOfCheckRun(check, sight);
}

function endStateOf({ state, result, reason, question, place, hadCheckAtStart, check }: SavedWork, endedAtMilliseconds: number, sight: CheckSight) {
  if (state === "done" && check?.how?.state === "passed") return stateOfCheckRun(check, sight);
  if (state === "done" && hadCheckAtStart && place === "done") return { kind: "doneWithoutCheck", endedAtMilliseconds, result: result ?? "" } as const;
  if (reason === runReasons.checkLeft && place === "done") return { kind: "doneWithoutCheck", endedAtMilliseconds, result: check?.result ?? "" } as const;
  if (state === "done") return { kind: "done", endedAtMilliseconds, result } as const;
  if (state === "failed") return { kind: "failed", endedAtMilliseconds, reason: reason ?? "" } as const;
  if (state === "interrupted") return { kind: "interrupted", endedAtMilliseconds, reason: reason ?? "", wasBotRemoved: reason === runReasons.botRemoved, ...(reason === reasonTexts.stoppedByUser && { wasStoppedByUser: true as const }) } as const;
  if (state === "cancelled" && reason === runReasons.restored) return { kind: "cancelledByCopy", endedAtMilliseconds } as const;
  if (state === "cancelled") return { kind: "closedByMove", endedAtMilliseconds, text: question.text ?? (reason === runReasons.checkLeft && check ? check.result : null) } as const;
  if (state === "waiting") return { kind: "waiting", endedAtMilliseconds, result: result ?? "" } as const;
  return { kind: "notFinished", endedAtMilliseconds, result } as const;
}

const endedWaits: Readonly<Record<string, "botRemoved" | "botBeingRemoved" | "botChanged" | "approvalTaken" | "startTakenBack">> = {
  [runReasons.botRemoved]: "botRemoved",
  [runReasons.botBeingRemoved]: "botBeingRemoved",
  [runReasons.botChanged]: "botChanged",
  [runReasons.approvalTaken]: "approvalTaken",
  [runReasons.startTakenBack]: "startTakenBack",
};

export function reasonOfEndedWait(reason: string) {
  if (reason.startsWith(runReasons.startNotAllowed)) return "startNotAllowed";
  return endedWaits[reason] ?? (reason.startsWith(runReasons.waitNotSaved) ? "waitNotSaved" : "notStarted");
}

// The run made no message yet, or ended before it made one.
function waitStateOf({ waitsFor, waitsSinceMilliseconds, changedAfterStart, reason, endedAtMilliseconds }: SavedWork) {
  if (endedAtMilliseconds !== null) return reason === runReasons.restored ? ({ kind: "cancelledByCopy", endedAtMilliseconds } as const) : ({ kind: "waitEnded", endedAtMilliseconds, reason: reasonOfEndedWait(reason ?? "") } as const);
  const removed = waitsFor.filter(({ isRemoved }) => isRemoved).map(({ number, title }) => ({ number, title }));
  if (removed.length) return { kind: "waitedCardRemoved", removed, changedAfterStart } as const;
  const inState = (wanted: "missing" | "toConfirm") => waitsFor.filter((card) => stateOfWaited(card).state === wanted).map(({ number }) => number);
  return { kind: "waitsForCards", missing: inState("missing"), toConfirm: inState("toConfirm"), changedAfterStart, ...(waitsSinceMilliseconds !== null && { sinceMilliseconds: waitsSinceMilliseconds }) } as const;
}

export function workOf(saved: SavedWork, viewOf: ViewOfBackground, sight: CheckSight) {
  const { run, bot, startedBy, last, endedAtMilliseconds } = saved;
  const about = { run, bot, ...(startedBy && { startedBy }) };
  if (last === null) return { ...about, delivery: null, ...waitStateOf(saved) };
  return { ...about, delivery: last.delivery, ...(endedAtMilliseconds === null ? stateWithCheck({ ...saved, last }, viewOf, sight) : endStateOf(saved, endedAtMilliseconds, sight)) };
}

export type CardWork = ReturnType<typeof workOf>;

function lineOfBot(state: ReturnType<typeof openStateOf>) {
  if (state.kind === "working") return { kind: state.kind, sinceMilliseconds: state.sinceMilliseconds };
  return state.kind === "inBackground" ? { kind: state.kind, oldestWork: state.works[0]?.name ?? null } : { kind: state.kind };
}

export function lineOfWork(work: CardWork) {
  if (work.kind === "working" || work.kind === "inBackground") return lineOfBot(work);
  if (work.kind === "afterFailedCheck") return { kind: work.kind, now: lineOfBot(work.now) };
  if (work.kind === "checking") return { kind: work.kind, startedAtMilliseconds: work.check.startedAtMilliseconds };
  if (work.kind === "donePassed") return { kind: work.kind, result: work.result };
  if (work.kind === "done") return { kind: work.kind, result: work.result ?? "" };
  if (work.kind === "waiting") return { kind: work.kind, sinceMilliseconds: work.endedAtMilliseconds, result: work.result };
  if (work.kind === "waitsForCards") return { kind: work.kind, missing: work.missing, toConfirm: work.toConfirm, ...("sinceMilliseconds" in work && { sinceMilliseconds: work.sinceMilliseconds }) };
  return { kind: work.kind };
}

export type LineWork = ReturnType<typeof lineOfWork>;
