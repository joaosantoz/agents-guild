import type { CardChangeView, CardDetailsView } from "../../contract/board.ts";
import type { WaitReason } from "../../contract/queue.ts";
import type { BotView } from "../../contract/team.ts";
import type { BotState, CardWork, CheckState, EndState, LastWords, LineWork, RunMessage, WaitState, Work } from "../../contract/work.ts";
import { elapsedText } from "../agents/rows.ts";
import type { LimitedMessage } from "../limits/text.ts";
import { backAtText } from "../reminders/text.ts";
import { lineOf, type WorkLine } from "../team/background.ts";
import { timeText, waitText } from "../team/queue-text.ts";
import { botText } from "../team/text.ts";
import { placeText, type NextCheck, lineText as checkLine } from "./check-text.ts";

export type Step = "Start" | "Try again" | "Send back";
export type WorkTone = "stopped" | "waits" | "done" | "working" | "needsYou" | "error" | "review" | "result";
export type LineText = { readonly text: string; readonly tone: WorkTone };
export type Status = { readonly text: string; readonly tone: WorkTone; readonly time: string | null; readonly beforeSaid?: string; readonly said: string | null; readonly isFromBot: boolean; readonly works: readonly WorkLine[]; readonly notes: readonly string[] };
export type Obstacle = { readonly text: string; readonly note: string; readonly canTurnOn: boolean };

type BotWork = Work & (BotState | EndState);
type OpenWork = Work & BotState;
type NeedsUser = Extract<OpenWork, { readonly kind: "needsUser" }>;

const longestResult = 200;
const openKinds: readonly CardWork["kind"][] = ["waitsForBot", "answerWaits", "reminderWaits", "notConfirmed", "working", "inBackground", "needsUser"];
const fieldNames: Readonly<Partial<Record<CardChangeView["field"], string>>> = { title: "the title", details: "the details", done_when: 'the "done when"' };

const runningChecks: readonly CardWork["kind"][] = ["checkWaits", "oldCommandOpen", "checking"];
const pendingChecks: readonly CardWork["kind"][] = ["checkFailed", "checkCut", "checkStopped", "checkDidNotRun"];
const openChecks = [...runningChecks, ...pendingChecks];
const endedChecks: readonly CardWork["kind"][] = ["donePassed", "doneWithoutCheck"];

const text = {
  waitsForBot: { text: "Waits to begin", tone: "waits" },
  answerWaits: { text: "Your answer waits", tone: "waits" },
  reminderWaits: { text: "Waits for the result", tone: "waits" },
  notConfirmed: { text: "Not confirmed", tone: "error" },
  needsUser: { text: "Needs you", tone: "needsYou" },
  notFinished: { text: "Not finished", tone: "review" },
  failed: { text: "Failed", tone: "error" },
  interrupted: { text: "Interrupted", tone: "error" },
  cancelledByCopy: { text: "Cancelled", tone: "stopped" },
} as const satisfies Partial<Record<LineWork["kind"], LineText>>;
const lineTexts: Readonly<Partial<Record<LineWork["kind"], LineText>>> = text;

const unconfirmed: Readonly<Record<RunMessage, string>> = { card: "this card", answer: "your answer", reminder: "the reminder of the app", check: "the output of the Check" };

// The page can know that the hour came before the server says that the bot is back.
const backOf = ({ comesBackAtMilliseconds: back }: { readonly comesBackAtMilliseconds?: number }, now: number): number | null => (back !== undefined && back > now ? back : null);

// Nothing goes out in a pause, so the hour isn't promised.
function stopped(back: number, now: number, isPaused: boolean): LineText {
  return { text: isPaused ? "Waits for its reminder" : `B${backAtText(back, now).slice(1)}`, tone: "waits" };
}

export function lineText(work: LineWork | null, now: number, isPaused = false): LineText | null {
  if (!work || work.kind === "closedByMove") return null;
  const back = work.kind === "working" ? backOf(work, now) : null;
  if (back !== null) return stopped(back, now, isPaused);
  if (work.kind === "working") return { text: `Working · ${elapsedText(now - work.sinceMilliseconds)}`, tone: "working" };
  if (work.kind === "inBackground") return { text: ["In the background", work.oldestWork].filter(Boolean).join(" · "), tone: "working" };
  if (work.kind === "done" || work.kind === "donePassed") return { text: `Result: ${work.result.slice(0, longestResult)}`, tone: "result" };
  if (work.kind === "waiting") return { text: `Waits for ${work.result.slice(0, longestResult)} · since ${timeText(work.sinceMilliseconds, now)}`, tone: "waits" };
  if (work.kind === "afterFailedCheck") return checkLine(work, now) ?? lineText(work.now, now, isPaused);
  return lineTexts[work.kind] ?? checkLine(work, now);
}

const isOfCheck = (work: CardWork): work is Work & CheckState => work.kind === "afterFailedCheck" || openChecks.includes(work.kind) || endedChecks.includes(work.kind);
const waitsForOthers = (work: CardWork | null): boolean => work?.kind === "waitsForCards" || work?.kind === "waitedCardRemoved";
const isOfWait = (work: CardWork): work is Work & WaitState => waitsForOthers(work) || work.kind === "waitEnded";
const isOpen = (work: BotWork): work is OpenWork => openKinds.includes(work.kind);

// The part of the bot, without its Check. After a Check that failed, the bot has the card again.
export function workOfBot(work: CardWork | null): BotWork | null {
  if (work?.kind === "afterFailedCheck") return { run: work.run, delivery: work.delivery, bot: work.bot, ...work.now };
  return work && !isOfCheck(work) && !isOfWait(work) ? work : null;
}

export const canCancel = (work: CardWork | null): boolean => waitsForOthers(work) || (work?.kind === "waitsForBot" && work.canCancel);

export function openWork(work: CardWork | null): OpenWork | null {
  const ofBot = workOfBot(work);
  return ofBot && isOpen(ofBot) ? ofBot : null;
}

export const isCheckRunning = (work: CardWork | null): boolean => work !== null && runningChecks.includes(work.kind);
// The Check ended without passing, and the user decides how to go on.
export const isCheckPending = (work: CardWork | null): boolean => work !== null && pendingChecks.includes(work.kind);
export const isRunGoingOn = (work: CardWork | null): boolean => openWork(work) !== null || isCheckRunning(work) || waitsForOthers(work);

export function questionOf(work: CardWork | null): (NeedsUser & { readonly key: string }) | null {
  const open = openWork(work);
  return open?.kind === "needsUser" ? { ...open, key: `${open.run} ${open.question}` } : null;
}

function listed(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

// A run that an older version saved has no last words.
export const noWordsText = (words: LastWords | undefined): string => (words?.kind === "nothing" ? "It wrote nothing before it ended." : "Its last words can't be read now.");

function withoutResult({ bot: { name }, sinceMilliseconds, lastWords }: NeedsUser, now: number): Status {
  const title = { text: `${name} ended without a result`, tone: "needsYou", time: `since ${timeText(sinceMilliseconds, now)}`, works: [] } as const;
  const next = `The app already asked for the result, and it didn't come. Tell ${name} what to do.`;
  if (lastWords?.kind !== "written") return { ...title, said: null, isFromBot: false, notes: [noWordsText(lastWords), next] };
  const cut = lastWords.isCut ? ["The start of what it said. The rest is in the conversation."] : [];
  return { ...title, beforeSaid: `Its last words, at ${timeText(lastWords.atMilliseconds, now)}:`, said: lastWords.text, isFromBot: true, notes: [...cut, next] };
}

// The time is apart from the text, which a screen reader reads at each change.
export function statusOf(work: BotWork, waitsBecause: WaitReason | null, now: number, isPaused = false): Status {
  const { name } = work.bot;
  const plain = { time: null, said: null, isFromBot: false, works: [], notes: [] };
  const because = waitsBecause ? [waitText(waitsBecause, now)] : [];
  const keepsText = `What changes on the card now doesn't reach ${name} in this run.`;
  const back = work.kind === "working" || work.kind === "inBackground" ? backOf(work, now) : null;
  switch (work.kind) {
    case "waitsForBot":
      return { ...plain, ...text.waitsForBot, notes: [...because, keepsText] };
    case "answerWaits":
      return { ...plain, ...text.answerWaits, notes: because };
    case "reminderWaits":
      return { ...plain, ...text.reminderWaits, notes: [`The app asks ${name} for it when the bot is free.`] };
    case "notConfirmed":
      return { ...plain, ...text.notConfirmed, notes: [`${name} may not have received ${unconfirmed[work.message]}. Solve it in the Inbox.`] };
    case "working":
      if (back !== null) return { ...plain, ...stopped(back, now, isPaused), notes: [isPaused ? `The team is paused, so ${name} comes back after you resume it.` : `${name} ended its turn and set a reminder for this hour. The app waits for it before it asks for the result.`, keepsText] };
      return { ...plain, text: `${name} is working`, tone: "working", time: elapsedText(now - work.sinceMilliseconds), notes: [keepsText] };
    case "inBackground":
      return { ...plain, text: "In the background", tone: "working", works: work.works.map((one) => lineOf(one, now)), notes: [`${name} answered without a result, and this work goes on. The app waits for it until ${timeText(work.untilMilliseconds, now)}, and then asks ${name} for the result.`, ...(back === null || isPaused ? [] : [`${name} also comes ${backAtText(back, now)}.`])] };
    case "needsUser":
      if (work.text === null) return withoutResult(work, now);
      return { ...plain, text: `${name} needs you`, tone: "needsYou", time: `since ${timeText(work.sinceMilliseconds, now)}`, said: work.text, isFromBot: true };
    case "done":
      return { ...plain, text: `Done by ${name}`, tone: "done", time: timeText(work.endedAtMilliseconds, now), said: work.result, isFromBot: true };
    case "notFinished":
      return { ...plain, text: `${name} didn't finish`, tone: "review", time: timeText(work.endedAtMilliseconds, now), said: work.result, isFromBot: true };
    case "waiting":
      return { ...plain, text: `${name} waits`, tone: "waits", time: `since ${timeText(work.endedAtMilliseconds, now)}`, said: work.result, isFromBot: true };
    case "failed":
      return { ...plain, ...text.failed, time: timeText(work.endedAtMilliseconds, now), said: work.reason || null };
    case "interrupted":
      if (work.wasStoppedByUser) return { ...plain, text: "Stopped by you", tone: "stopped", time: timeText(work.endedAtMilliseconds, now) };
      return { ...plain, ...text.interrupted, time: timeText(work.endedAtMilliseconds, now), said: (!work.wasBotRemoved && work.reason) || null };
    case "cancelledByCopy":
      return { ...plain, text: "Cancelled by a restored copy", tone: "stopped", time: timeText(work.endedAtMilliseconds, now) };
    case "closedByMove":
      return { ...plain, text: "You moved this card, so this run ended.", tone: "stopped", said: work.text, isFromBot: true };
  }
}

export function statusOfCard(work: CardWork | null, waitsBecause: WaitReason | null, now: number, limited: LimitedMessage | null = null, isPaused = false): Status | null {
  if (limited) return { text: limited.state, tone: "waits", time: null, said: null, isFromBot: false, works: [], notes: limited.note === null ? [] : [limited.note] };
  const ofBot = workOfBot(work);
  const status = ofBot && statusOf(ofBot, waitsBecause, now, isPaused);
  return status && work?.kind === "afterFailedCheck" && work.now.kind === "waitsForBot" ? { ...status, text: "Check failed, waits for the bot" } : status;
}

// What a bot wrote about the card, which can mention other cards.
export function textsOfBot(work: CardWork | null): readonly string[] {
  const status = statusOfCard(work, null, 0);
  const result = work && "result" in work ? work.result : null;
  return [status?.isFromBot ? status.said : null, result].filter((one) => one !== null);
}

// What the user can do next with a card that has no open run.
export function stepOf({ place, bot }: Pick<CardDetailsView, "place" | "bot">, work: CardWork | null): Step | null {
  if (!work) return place === "done" ? null : "Start";
  if (isRunGoingOn(work)) return null;
  if (bot !== null && bot !== work.bot.id) return "Start";
  if (place === "done") return "Send back";
  return work.kind === "done" || work.kind === "waitEnded" || endedChecks.includes(work.kind) ? "Start" : "Try again";
}

function checkSeenIn(work: CardWork | null): number | null {
  if (work?.kind === "checkFailed") return work.last.check;
  return work?.kind === "checkCut" || work?.kind === "checkStopped" ? work.check.check : null;
}

function worktreeSeenIn(work: CardWork | null): string | null {
  if (work?.kind === "checkDidNotRun") return work.worktree;
  if (work?.kind === "checkFailed") return work.last.isWorktree ? work.last.folder : null;
  return (work?.kind === "checkCut" || work?.kind === "checkStopped") && work.check.isWorktree ? work.check.folder : null;
}

// Running the Check again goes back to the place of the last result.
function nextPlace({ folder, allowsWorktree }: Extract<NextCheck, { readonly kind: "ready" }>, work: CardWork | null, name: string): string {
  const worktree = worktreeSeenIn(work);
  if (worktree !== null && !allowsWorktree) return `${name} worked in the worktree ${worktree}, and this Check doesn't allow one. Allow it in the Check, or send the card back.`;
  if (worktree !== null) return placeText({ folder: worktree, isWorktree: true });
  return allowsWorktree && !isCheckPending(work) ? `In ${folder}, or in the worktree that ${name} gives with its result.` : placeText({ folder, isWorktree: false });
}

// The command that runs next, unless the section already shows it as the one that didn't pass.
export function nextCommand(next: NextCheck, work: CardWork | null, name: string): { readonly text: string; readonly command: string; readonly place: string } | null {
  if (next.kind !== "ready" || checkSeenIn(work) === next.id) return null;
  return {
    text: isCheckPending(work) ? "Run the Check again uses the command that is saved now:" : `When ${name} says that it is done, this command runs:`,
    command: next.command,
    place: nextPlace(next, work, name),
  };
}

export function obstacleOf({ bot: id }: Pick<CardDetailsView, "bot">, bot: BotView | null, work: CardWork | null): Obstacle | null {
  if (id === null) return { text: "This card has no bot.", note: "Choose one to start it.", canTurnOn: false };
  if (!bot || bot.state.kind === "removing") {
    if (work?.kind === "interrupted" && work.wasBotRemoved && work.bot.id === id) return { text: `${work.bot.name} was removed before it finished.`, note: "Choose another bot to start it again.", canTurnOn: false };
    return { text: "The bot of this card was removed.", note: "Choose another one to start it.", canTurnOn: false };
  }
  if (bot.state.kind === "off") return { text: `${bot.name} is off.`, note: isCheckPending(work) ? "Turn it on to start this card." : "Turn it on to start this card, or choose another bot.", canTurnOn: true };
  return bot.state.kind === "stuck" ? { text: `${bot.name} has a problem.`, note: botText(bot, null).reason ?? "", canTurnOn: false } : null;
}

const hasOutput = (work: CardWork | null): boolean => work?.kind === "checkFailed" || (work?.kind === "checkDidNotRun" && work.reason.kind === "commandNotFound");

function hasTextOfBot(work: CardWork | null): boolean {
  if (work?.kind === "closedByMove") return work.text !== null;
  return isCheckPending(work) || work?.kind === "waiting" || ((work?.kind === "notFinished" || work?.kind === "done") && work.result !== null);
}

// What a start does besides sending the card. The warning is about a text that changed after somebody approved it.
export function startNotes({ approval, isFixed }: Pick<CardDetailsView, "approval" | "isFixed">, step: Step, name: string, work: CardWork | null): { readonly first: string | null; readonly warning: string | null; readonly notes: readonly string[] } {
  const first: Readonly<Record<Step, string | null>> = {
    Start: `${name} receives this card, and begins when it is free.`,
    "Try again": `Try again sends the card${hasOutput(work) ? " and this output" : ""} to ${name}${hasTextOfBot(work) && !hasOutput(work) ? " with this text" : ""}. A comment that you add before goes too.`,
    "Send back": null,
  };
  const changed = [...new Set((approval?.changedSince ?? []).map(({ field }) => fieldNames[field]).filter((field) => field !== undefined))];
  const [them, are] = changed.length === 1 && changed[0] !== fieldNames.details ? ["it", "it is"] : ["them", "they are"];
  const isApproved = approval?.author.kind === "user" && !approval.changedSince.length;
  return {
    first: first[step],
    warning: changed.length ? `T${listed(changed).slice(1)} changed after this card was approved. Read ${them} below: ${step} approves ${them} as ${are} now.` : null,
    notes: [...(isApproved || changed.length ? [] : [`${step} also approves the texts below.`]), ...(isFixed ? [`This card is fixed. ${step} lets it move, because it goes to Doing.`] : [])],
  };
}

export const newCommentsText = (count: number): string => (count === 1 ? "A comment arrived while the card was open." : `${count} comments arrived while the card was open.`);

export function changeBotText(work: CardWork | null): string | null {
  const open = openWork(work);
  if (open?.kind === "waitsForBot" && open.canCancel) return "Cancel the run to change the bot.";
  return open || (work && openChecks.includes(work.kind)) ? "The bot can change when this run ends." : null;
}

export function removalText(work: CardWork | null): string | null {
  if (work && waitsForOthers(work)) return `${work.bot.name} won't receive it.`;
  const open = openWork(work);
  if (!open) return null;
  if (open.kind === "waitsForBot") return `${open.bot.name} won't receive it.`;
  return open.kind === "needsUser" ? `The question of ${open.bot.name} is closed.` : `${open.bot.name} goes on working, and its result won't appear on the board.`;
}
