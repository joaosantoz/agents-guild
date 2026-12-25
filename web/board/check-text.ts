import type { CardWork, CheckRun, FailedRun, LineWork, NotRunReason } from "../../contract/work.ts";
import { timeText } from "../team/queue-text.ts";

export type CheckTone = "stopped" | "working" | "review" | "error";
export type LineText = { readonly text: string; readonly tone: CheckTone };

const lines: Readonly<Partial<Record<LineWork["kind"], LineText>>> = {
  checkWaits: { text: "Waits for another Check", tone: "stopped" },
  oldCommandOpen: { text: "Waits for another Check", tone: "stopped" },
  checkFailed: { text: "Check failed", tone: "error" },
  checkCut: { text: "Check interrupted", tone: "error" },
  checkStopped: { text: "Check stopped", tone: "error" },
  checkDidNotRun: { text: "Check didn't run", tone: "error" },
  doneWithoutCheck: { text: "Done without its Check", tone: "review" },
};

// Only the states of a Check. The others have no text on the page yet.
export function lineText(work: LineWork | null, now: number): LineText | null {
  if (work?.kind === "checking") return { text: `Checking since ${timeText(work.startedAtMilliseconds, now)}`, tone: "working" };
  if (work?.kind === "afterFailedCheck") return work.now.kind === "waitsForBot" ? { text: "Check failed, waits for the bot", tone: "stopped" } : null;
  return (work && lines[work.kind]) ?? null;
}

export type CheckText = {
  readonly title: string;
  readonly tone: CheckTone;
  readonly notes: readonly string[];
  readonly command: string | null;
  readonly folder: string | null;
  readonly result: string | null;
  readonly output: string | null;
};

const mayBeOpenText = "The app can't say that everything that the command opened has ended.";
const openNotes = ({ mayBeOpen }: { readonly mayBeOpen: boolean }): readonly string[] => (mayBeOpen ? [mayBeOpenText] : []);
const seconds = ({ startedAtMilliseconds, endedAtMilliseconds }: CheckRun): string => `${Math.max(0, Math.round((endedAtMilliseconds - startedAtMilliseconds) / 1000))} s`;

function endText(run: FailedRun): string {
  if (run.ending.kind === "timeLimit") return `The command was stopped at the limit of time, after ${seconds(run)}.`;
  return run.ending.kind === "signal" ? `The command was ended by the signal ${run.ending.signal}, after ${seconds(run)}.` : `The command ended with ${run.ending.code}, after ${seconds(run)}.`;
}

const timesText = (count: number): string => (count === 1 ? "once" : `${count} times`);

function reasonText(reason: NotRunReason, bot: string): string {
  if (reason.kind === "commandNotFound") return `The command wasn't found. The app looks for it in: ${reason.path}`;
  const texts = {
    folderNotFound: `The folder of ${bot} isn't there.`,
    folderChanged: `The folder of ${bot} isn't the one that you confirmed.`,
    checkRemoved: "The Check was removed during this run.",
    checkNotConfirmed: "The Check waits for your confirmation.",
    notStarted: "The command couldn't begin.",
  } as const;
  return texts[reason.kind];
}

export function checkText(work: CardWork | null, now: number): CheckText | null {
  if (!work) return null;
  const { name } = work.bot;
  const none = { notes: [], command: null, folder: null, result: null, output: null } as const;
  const at = (milliseconds: number) => timeText(milliseconds, now);
  switch (work.kind) {
    case "checkWaits":
      return { ...none, title: "Waits for another Check", tone: "stopped", notes: [`${name} says that this card is done. Its Check begins when another one ends.`], command: work.check.command, folder: work.check.folder, result: work.result };
    case "oldCommandOpen":
      return { ...none, title: "Waits for another Check", tone: "stopped", notes: [`The command of an earlier Check may still be open, as the process ${work.process}. The app doesn't close it. This Check begins when it ends.`], command: work.check.command, folder: work.check.folder, result: work.result };
    case "checking":
      return { ...none, title: `Checking since ${at(work.check.startedAtMilliseconds)}`, tone: "working", notes: [`The command can take at most ${Math.round(work.limitMilliseconds / 60_000)} minutes.`], command: work.check.command, folder: work.check.folder, result: work.result };
    case "afterFailedCheck":
      return {
        ...none,
        title: `The Check failed ${timesText(work.failures)}`,
        tone: "review",
        notes: [endText(work.last), work.now.kind === "waitsForBot" ? `${name} receives the end of the output when it is free.` : `${name} received the end of the output.`, `After ${work.mostFailures} failures, the card needs you.`, ...openNotes(work.last)],
        command: work.last.command,
        folder: work.last.folder,
        output: work.last.output,
      };
    case "checkFailed":
      return {
        title: `The Check failed ${work.wasRunByUser ? "again" : timesText(work.failures)} · ${at(work.last.endedAtMilliseconds)}`,
        tone: "error",
        notes: [endText(work.last), ...(work.wasRunByUser ? [`You ran it again, so this failure didn't go to ${name}.`] : []), ...openNotes(work.last)],
        command: work.last.command,
        folder: work.last.folder,
        result: work.result,
        output: work.last.output,
      };
    case "checkCut":
      return { ...none, title: `Check interrupted · ${at(work.endedAtMilliseconds)}`, tone: "error", notes: ["The app stopped while the command was running, so it doesn't know the result. It doesn't run the command again by itself, because that may not be safe.", ...openNotes(work)], command: work.check.command, folder: work.check.folder, result: work.result };
    case "checkStopped":
      return { ...none, title: `You stopped the Check · ${at(work.endedAtMilliseconds)}`, tone: "error", notes: [`${name} says that this card is done, and the Check didn't prove it.`, ...openNotes(work)], command: work.check.command, folder: work.check.folder, result: work.result };
    case "checkDidNotRun":
      return { ...none, title: `The Check didn't run · ${at(work.endedAtMilliseconds)}`, tone: "error", notes: [reasonText(work.reason, name), ...(work.reason.kind === "commandNotFound" ? openNotes(work.reason) : [])], result: work.result, output: work.reason.kind === "commandNotFound" ? work.reason.output : null };
    case "donePassed":
      return { title: `The Check passed · ${at(work.endedAtMilliseconds)}`, tone: "stopped", notes: [`After ${seconds(work.check)}. It proves only that the command ended without an error.`, ...openNotes(work.check)], command: work.check.command, folder: work.check.folder, result: work.result, output: work.check.output };
    case "doneWithoutCheck":
      return { ...none, title: `Done without its Check · ${at(work.endedAtMilliseconds)}`, tone: "review", notes: ["You moved this card to Done. The command didn't pass."], result: work.result };
    default:
      return null;
  }
}
