import { runReasons } from "../ports/runs.ts";
import type { SavedWork } from "../ports/works.ts";
import type { BackgroundView } from "./background.ts";
import { longestWorkWait, worksOfRun } from "./reminders.ts";

export type ViewOfBackground = (bot: number, session: number | null) => BackgroundView;

function openStateOf({ bot, state, canCancel, question, receivedAtMilliseconds, last }: SavedWork, viewOf: ViewOfBackground) {
  const { delivery, part } = last;
  if (state === "needs user") return { kind: "needsUser", sinceMilliseconds: question.askedAtMilliseconds, question: question.number, text: question.text, hasNewerResult: question.hasNewerResult } as const;
  if (last.state === "waiting" && part === "card") return { kind: "waitsForBot", delivery, canCancel } as const;
  if (last.state === "waiting" && part === "answer") return { kind: "answerWaits", delivery } as const;
  // Nothing sends the part "check" yet.
  if (last.state === "waiting" && part === "check") return { kind: "waitsForBot", delivery, canCancel: false } as const;
  if (last.state === "waiting") return { kind: "reminderWaits", delivery } as const;
  if (last.state === "unconfirmed") return { kind: "notConfirmed", delivery, message: part } as const;
  const works = last.state === "finished" ? worksOfRun(last, viewOf(bot.id, last.session)) : [];
  if (works.length) return { kind: "inBackground", works, untilMilliseconds: last.endedAtMilliseconds + longestWorkWait } as const;
  return { kind: "working", sinceMilliseconds: receivedAtMilliseconds } as const;
}

function endStateOf({ state, result, reason, question }: SavedWork, endedAtMilliseconds: number) {
  if (state === "done") return { kind: "done", endedAtMilliseconds, result } as const;
  if (state === "failed") return { kind: "failed", endedAtMilliseconds, reason: reason ?? "" } as const;
  if (state === "interrupted") return { kind: "interrupted", endedAtMilliseconds, reason: reason ?? "", wasBotRemoved: reason === runReasons.botRemoved } as const;
  if (state === "cancelled" && reason === runReasons.restored) return { kind: "cancelledByCopy", endedAtMilliseconds } as const;
  if (state === "cancelled") return { kind: "closedByMove", endedAtMilliseconds, text: question.text } as const;
  return { kind: "notFinished", endedAtMilliseconds, result } as const;
}

export function workOf(saved: SavedWork, viewOf: ViewOfBackground) {
  const { run, bot, endedAtMilliseconds } = saved;
  return { run, bot, ...(endedAtMilliseconds === null ? openStateOf(saved, viewOf) : endStateOf(saved, endedAtMilliseconds)) };
}

export type CardWork = ReturnType<typeof workOf>;

export function lineOfWork(work: CardWork) {
  if (work.kind === "working") return { kind: work.kind, sinceMilliseconds: work.sinceMilliseconds };
  if (work.kind === "inBackground") return { kind: work.kind, oldestWork: work.works[0]?.name ?? null };
  if (work.kind === "done") return { kind: work.kind, result: work.result ?? "" };
  return { kind: work.kind };
}

export type LineWork = ReturnType<typeof lineOfWork>;
