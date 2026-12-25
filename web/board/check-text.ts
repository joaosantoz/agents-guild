import type { CheckAnswer } from "../../contract/checks.ts";
import type { CardWork, CheckCommand, CheckRun, FailedRun, LineWork, NotRunReason } from "../../contract/work.ts";
import { elapsedText } from "../agents/rows.ts";
import { timeText } from "../team/queue-text.ts";

export type CheckTone = "waits" | "done" | "working" | "review" | "error";
export type LineText = { readonly text: string; readonly tone: CheckTone };
export type CheckReading = { readonly kind: "notRead" } | ({ readonly kind: "read" } & CheckAnswer);

export const mostMinutes = 10;

const lines: Readonly<Partial<Record<LineWork["kind"], LineText>>> = {
  checkWaits: { text: "Waits for another Check", tone: "waits" },
  oldCommandOpen: { text: "Waits for another Check", tone: "waits" },
  checkFailed: { text: "Check failed", tone: "error" },
  checkCut: { text: "Check interrupted", tone: "error" },
  checkStopped: { text: "Check stopped", tone: "error" },
  checkDidNotRun: { text: "Check didn't run", tone: "error" },
  doneWithoutCheck: { text: "Done without its Check", tone: "review" },
};

// Only the states of a Check. work.ts has the others.
export function lineText(work: LineWork | null, now: number): LineText | null {
  if (work?.kind === "checking") return { text: `Checking · ${elapsedText(now - work.startedAtMilliseconds)}`, tone: "working" };
  if (work?.kind === "afterFailedCheck") return work.now.kind === "waitsForBot" ? { text: "Check failed, waits for the bot", tone: "waits" } : null;
  return (work && lines[work.kind]) ?? null;
}

// The time is apart from the title, which a screen reader reads at each change.
export type CheckText = {
  readonly title: string;
  readonly time: string | null;
  readonly tone: CheckTone;
  readonly passed: string | null;
  readonly notes: readonly string[];
  readonly warning: string | null;
  readonly path: string | null;
  readonly command: string | null;
  readonly place: string | null;
  readonly result: string | null;
  readonly output: string | null;
  readonly isOutputOpen: boolean;
};

const mayBeOpenText = "The app can't say that everything that the command opened has ended.";
const warningOf = ({ mayBeOpen }: { readonly mayBeOpen: boolean }): string | null => (mayBeOpen ? mayBeOpenText : null);
const seconds = ({ startedAtMilliseconds, endedAtMilliseconds }: CheckRun): string => `${Math.max(0, Math.round((endedAtMilliseconds - startedAtMilliseconds) / 1000))} s`;

function endText(run: FailedRun): string {
  if (run.ending.kind === "timeLimit") return `the command was stopped at the limit of ${mostMinutes} minutes.`;
  return run.ending.kind === "signal" ? `the command was ended by the signal ${run.ending.signal}, after ${seconds(run)}.` : `the command ended with ${run.ending.code}, after ${seconds(run)}.`;
}

export const placeText = ({ folder, isWorktree }: Pick<CheckCommand, "folder" | "isWorktree">): string => (isWorktree ? `In the worktree ${folder}. The folder of the bot isn't checked.` : `In ${folder}. Work in a worktree isn't checked.`);

const sentence = (text: string): string => `${text.slice(0, 1).toUpperCase()}${text.slice(1)}`;
const timesText = (count: number): string => (count === 1 ? "once" : `${count} times`);

function reasonText(reason: NotRunReason, bot: string, worktree: string | null): string {
  if (worktree !== null && reason.kind === "folderNotFound") return `The worktree ${worktree} isn't there, or the folder of ${bot} isn't.`;
  if (worktree !== null && reason.kind === "folderChanged") return `The app couldn't confirm that ${worktree} is still the worktree that ${bot} gave, in the folder that you confirmed.`;
  const texts = {
    folderNotFound: `The folder of ${bot} isn't there.`,
    folderChanged: `The folder of ${bot} isn't the one that you confirmed.`,
    checkRemoved: "The Check was removed during this run.",
    checkNotConfirmed: "The team came back from a copy, and the Check waits for your confirmation.",
    commandNotFound: "The command wasn't found. The app looks for it in:",
    notStarted: "The command couldn't begin.",
  } as const;
  return texts[reason.kind];
}

export function checkText(work: CardWork | null, now: number): CheckText | null {
  if (!work) return null;
  const { name } = work.bot;
  const none = { time: null, passed: null, notes: [], warning: null, path: null, command: null, place: null, result: null, output: null, isOutputOpen: false } as const;
  const at = (milliseconds: number) => timeText(milliseconds, now);
  switch (work.kind) {
    case "checkWaits":
      return { ...none, title: "Waits for another Check", tone: "waits", notes: [`${name} says that this card is done. Its Check begins when another one ends.`], command: work.check.command, place: placeText(work.check), result: work.result };
    case "oldCommandOpen":
      return { ...none, title: "Waits for another Check", tone: "waits", notes: [`The command of an earlier Check may still be open, as the process ${work.process}. The app doesn't close it. This Check begins when it ends.`], command: work.check.command, place: placeText(work.check), result: work.result };
    case "checking":
      return { ...none, title: "Checking", time: `${elapsedText(now - work.check.startedAtMilliseconds)} of at most ${Math.round(work.limitMilliseconds / 60_000)}`, tone: "working", command: work.check.command, place: placeText(work.check), result: work.result };
    case "afterFailedCheck": {
      const isWaiting = work.now.kind === "waitsForBot";
      const failed = `The Check failed ${timesText(work.failures)}`;
      return {
        ...none,
        title: isWaiting ? `${failed}.` : `${failed}, and ${name} received the end of the output.`,
        tone: "review",
        notes: [...(isWaiting ? [`${name} receives the end of the output when it is free.`] : []), sentence(endText(work.last)), `After ${work.mostFailures} failures, the card needs you.`],
        warning: warningOf(work.last),
        command: work.last.command,
        place: placeText(work.last),
        output: work.last.output,
      };
    }
    case "checkFailed":
      return {
        ...none,
        title: `The Check failed ${work.wasRunByUser ? "again" : timesText(work.failures)}`,
        time: at(work.last.endedAtMilliseconds),
        tone: "error",
        notes: work.wasRunByUser ? [sentence(endText(work.last)), `You ran it again, so this failure didn't go to ${name}.`] : [[`The last time, ${endText(work.last)}`, ...(work.failures > 1 ? [`${name} received the first ${work.failures - 1} failures.`] : [])].join(" ")],
        warning: warningOf(work.last),
        command: work.last.command,
        place: placeText(work.last),
        result: work.result,
        output: work.last.output,
        isOutputOpen: true,
      };
    case "checkCut":
      return { ...none, title: "Check interrupted", time: at(work.endedAtMilliseconds), tone: "error", notes: ["The app stopped while the command was running, so it doesn't know the result. It doesn't run the command again by itself, because that may not be safe."], warning: warningOf(work), command: work.check.command, place: placeText(work.check), result: work.result };
    case "checkStopped":
      return { ...none, title: "You stopped the Check", time: at(work.endedAtMilliseconds), tone: "error", notes: [`${name} says that this card is done, and the Check didn't prove it.`], warning: warningOf(work), command: work.check.command, place: placeText(work.check), result: work.result };
    case "checkDidNotRun": {
      const isNotFound = work.reason.kind === "commandNotFound";
      return { ...none, title: "The Check didn't run", time: at(work.endedAtMilliseconds), tone: "error", notes: [reasonText(work.reason, name, work.worktree)], ...(isNotFound && { path: work.reason.path, warning: warningOf(work.reason), output: work.reason.output }), result: work.result };
    }
    case "donePassed":
      return { ...none, title: `Done by ${name}`, time: at(work.endedAtMilliseconds), tone: "done", passed: `after ${seconds(work.check)}. It proves only that the command ended without an error.`, warning: warningOf(work.check), command: work.check.command, place: placeText(work.check), result: work.result, output: work.check.output };
    case "doneWithoutCheck":
      return { ...none, title: "Done without its Check", time: at(work.endedAtMilliseconds), tone: "review", notes: ["You moved this card to Done. The command didn't pass."], result: work.result };
    default:
      return null;
  }
}

export type SavedText = {
  readonly text: string | null;
  readonly review: string | null;
  readonly command: string | null;
  readonly place: string | null;
  readonly change: "Add a Check…" | "Change…" | "Read and confirm…" | null;
};

// What the section Check says about the command that is saved on the card.
export function savedText({ check, place }: CheckAnswer, bot: string): SavedText {
  const command = check?.command ?? null;
  if (place.kind !== "folder") {
    const text = place.kind === "noBot" ? "Choose a bot first. The Check runs in the folder of the bot." : `The folder of ${bot} isn't there, so a Check can't run.`;
    return { text, review: null, command, place: check && `Saved for ${check.folder}.`, change: null };
  }
  if (!check) return { text: `A command that runs when ${bot} says that the card is done, to prove it.`, review: null, command, place: null, change: "Add a Check…" };
  if (check.state === "ready") return { text: null, review: null, command, place: check.allowsWorktree ? `In ${place.folder}, the folder of ${bot}, or in the worktree that ${bot} gives with its result.` : `In ${place.folder}, the folder of ${bot}. Work in a worktree isn't checked.`, change: "Change…" };
  const why = check.state === "notConfirmed" ? "the team came back from a copy, or its folder moved" : `the folder of ${bot} isn't the one that you saw`;
  return { text: null, review: `Not confirmed: ${why}. The command doesn't run until you confirm it.`, command, place: `Saved for ${check.folder}.`, change: "Read and confirm…" };
}

export type NextCheck = { readonly kind: "none" | "notRead" | "notConfirmed" } | { readonly kind: "ready"; readonly id: number; readonly command: string; readonly folder: string; readonly allowsWorktree: boolean };

// The command that a start, or running the Check again, would use.
export function nextCheck(reading: CheckReading): NextCheck {
  if (reading.kind === "notRead") return { kind: "notRead" };
  if (!reading.check) return { kind: "none" };
  const { state, id, command, folder, allowsWorktree } = reading.check;
  return state === "ready" ? { kind: "ready", id, command, folder, allowsWorktree } : { kind: "notConfirmed" };
}
