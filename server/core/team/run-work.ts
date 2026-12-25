import { runReasons } from "../ports/runs.ts";
import type { SavedWork } from "../ports/works.ts";
import type { BackgroundView } from "./background.ts";
import { afterFailedCheck, type CheckSight, stateOfCheckRun } from "./check-work.ts";
import { longestWorkWait, worksOfRun } from "./reminders.ts";

export type ViewOfBackground = (bot: number, session: number | null) => BackgroundView;

function openStateOf({ bot, state, canCancel, question, receivedAtMilliseconds, last }: SavedWork, viewOf: ViewOfBackground) {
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

function stateWithCheck(saved: SavedWork, viewOf: ViewOfBackground, sight: CheckSight) {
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
  if (state === "interrupted") return { kind: "interrupted", endedAtMilliseconds, reason: reason ?? "", wasBotRemoved: reason === runReasons.botRemoved } as const;
  if (state === "cancelled" && reason === runReasons.restored) return { kind: "cancelledByCopy", endedAtMilliseconds } as const;
  if (state === "cancelled") return { kind: "closedByMove", endedAtMilliseconds, text: question.text ?? (reason === runReasons.checkLeft && check ? check.result : null) } as const;
  return { kind: "notFinished", endedAtMilliseconds, result } as const;
}

export function workOf(saved: SavedWork, viewOf: ViewOfBackground, sight: CheckSight) {
  const { run, bot, last, endedAtMilliseconds } = saved;
  return { run, bot, delivery: last.delivery, ...(endedAtMilliseconds === null ? stateWithCheck(saved, viewOf, sight) : endStateOf(saved, endedAtMilliseconds, sight)) };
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
  return { kind: work.kind };
}

export type LineWork = ReturnType<typeof lineOfWork>;
