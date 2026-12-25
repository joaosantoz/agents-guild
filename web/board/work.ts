import type { CardChangeView, CardDetailsView } from "../../contract/board.ts";
import type { WaitReason } from "../../contract/queue.ts";
import type { BotView } from "../../contract/team.ts";
import type { BotState, CardWork, LineWork, RunMessage } from "../../contract/work.ts";
import { elapsedText } from "../agents/rows.ts";
import { lineOf, type WorkLine } from "../team/background.ts";
import { timeText, waitText } from "../team/queue-text.ts";
import { botText } from "../team/text.ts";

export type Step = "Start" | "Try again" | "Send back";
export type WorkTone = "stopped" | "working" | "needsYou" | "error" | "review" | "running" | "result";
export type LineText = { readonly text: string; readonly tone: WorkTone };
export type Status = { readonly text: string; readonly tone: WorkTone; readonly time: string | null; readonly said: string | null; readonly works: readonly WorkLine[]; readonly notes: readonly string[] };
export type Obstacle = { readonly text: string; readonly note: string; readonly canTurnOn: boolean };

type OpenWork = Extract<CardWork, BotState>;
type NeedsUser = Extract<CardWork, { readonly kind: "needsUser" }>;

const longestResult = 200;
const openKinds: readonly CardWork["kind"][] = ["waitsForBot", "answerWaits", "reminderWaits", "notConfirmed", "working", "inBackground", "needsUser"];
const fieldNames: Readonly<Partial<Record<CardChangeView["field"], string>>> = { title: "the title", details: "the details", done_when: 'the "done when"' };

const lineTexts: Readonly<Record<Exclude<LineWork["kind"], "working" | "inBackground" | "done" | "closedByMove">, LineText>> = {
  waitsForBot: { text: "Waits to begin", tone: "stopped" },
  answerWaits: { text: "Your answer waits", tone: "stopped" },
  reminderWaits: { text: "Waits for the result", tone: "stopped" },
  notConfirmed: { text: "Not confirmed", tone: "error" },
  needsUser: { text: "Needs you", tone: "needsYou" },
  notFinished: { text: "Not finished", tone: "review" },
  failed: { text: "Failed", tone: "error" },
  interrupted: { text: "Interrupted", tone: "error" },
  cancelledByCopy: { text: "Cancelled", tone: "stopped" },
};

const unconfirmed: Readonly<Record<RunMessage, string>> = { card: "this card", answer: "your answer", reminder: "the reminder of the app", check: "the output of the Check" };

export function lineText(work: LineWork | null, now: number): LineText | null {
  if (!work || work.kind === "closedByMove") return null;
  if (work.kind === "working") return { text: `Working · ${elapsedText(now - work.sinceMilliseconds)}`, tone: "working" };
  if (work.kind === "inBackground") return { text: ["In the background", work.oldestWork].filter(Boolean).join(" · "), tone: "working" };
  if (work.kind === "done") return { text: `Result: ${work.result.slice(0, longestResult)}`, tone: "result" };
  return lineTexts[work.kind];
}

const isOpen = (work: CardWork): work is OpenWork => openKinds.includes(work.kind);
export const openWork = (work: CardWork | null): OpenWork | null => (work && isOpen(work) ? work : null);
export const questionOf = (work: CardWork | null): (NeedsUser & { readonly key: string }) | null => (work?.kind === "needsUser" ? { ...work, key: `${work.run} ${work.question}` } : null);

function listed(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

// The time is apart from the text, which a screen reader reads at each change.
export function statusOf(work: CardWork, waitsBecause: WaitReason | null, now: number): Status {
  const { name } = work.bot;
  const plain = { time: null, said: null, works: [], notes: [] };
  const because = waitsBecause ? [waitText(waitsBecause, now)] : [];
  const keepsText = `What changes on the card now doesn't reach ${name} in this run.`;
  switch (work.kind) {
    case "waitsForBot":
      return { ...plain, ...lineTexts.waitsForBot, notes: [...because, keepsText] };
    case "answerWaits":
      return { ...plain, ...lineTexts.answerWaits, notes: because };
    case "reminderWaits":
      return { ...plain, ...lineTexts.reminderWaits, notes: [`The app asks ${name} for it when the bot is free.`] };
    case "notConfirmed":
      return { ...plain, ...lineTexts.notConfirmed, notes: [`${name} may not have received ${unconfirmed[work.message]}. Solve it in the Inbox.`] };
    case "working":
      return { ...plain, text: `${name} is working`, tone: "working", time: elapsedText(now - work.sinceMilliseconds), notes: [keepsText] };
    case "inBackground":
      return { ...plain, text: "In the background", tone: "working", works: work.works.map((one) => lineOf(one, now)), notes: [`${name} answered without a result, and this work goes on. The app waits for it until ${timeText(work.untilMilliseconds, now)}, and then asks ${name} for the result.`] };
    case "needsUser":
      return { ...plain, text: `${name} needs you`, tone: "needsYou", time: `since ${timeText(work.sinceMilliseconds, now)}`, said: work.text ?? `${name} ended its turn twice without saying the result. Look at the conversation, and tell it what to do.` };
    case "done":
      return { ...plain, text: `Done by ${name}`, tone: "running", time: timeText(work.endedAtMilliseconds, now), said: work.result };
    case "notFinished":
      return { ...plain, text: `${name} didn't finish`, tone: "review", time: timeText(work.endedAtMilliseconds, now), said: work.result };
    case "failed":
      return { ...plain, ...lineTexts.failed, time: timeText(work.endedAtMilliseconds, now), said: work.reason || null };
    case "interrupted":
      return { ...plain, ...lineTexts.interrupted, time: timeText(work.endedAtMilliseconds, now), said: (!work.wasBotRemoved && work.reason) || null };
    case "cancelledByCopy":
      return { ...plain, text: "Cancelled by a restored copy", tone: "stopped", time: timeText(work.endedAtMilliseconds, now) };
    case "closedByMove":
      return { ...plain, text: "You moved this card, so the question is closed.", tone: "stopped", said: work.text };
  }
}

// What the user can do next with a card that has no open run.
export function stepOf({ place, bot }: Pick<CardDetailsView, "place" | "bot">, work: CardWork | null): Step | null {
  if (!work) return place === "done" ? null : "Start";
  if (openWork(work)) return null;
  if (bot !== null && bot !== work.bot.id) return "Start";
  if (place === "done") return "Send back";
  return work.kind === "done" ? "Start" : "Try again";
}

export function obstacleOf({ bot: id }: Pick<CardDetailsView, "bot">, bot: BotView | null, work: CardWork | null): Obstacle | null {
  if (id === null) return { text: "This card has no bot.", note: "Choose one to start it.", canTurnOn: false };
  if (!bot || bot.state.kind === "removing") {
    if (work?.kind === "interrupted" && work.wasBotRemoved && work.bot.id === id) return { text: `${work.bot.name} was removed before it finished.`, note: "Choose another bot to start it again.", canTurnOn: false };
    return { text: "The bot of this card was removed.", note: "Choose another one to start it.", canTurnOn: false };
  }
  if (bot.state.kind === "off") return { text: `${bot.name} is off.`, note: "Turn it on to start this card, or choose another bot.", canTurnOn: true };
  return bot.state.kind === "stuck" ? { text: `${bot.name} has a problem.`, note: botText(bot, null).reason ?? "", canTurnOn: false } : null;
}

function hasTextOfBot(work: CardWork | null): boolean {
  if (work?.kind === "closedByMove") return work.text !== null;
  return (work?.kind === "notFinished" || work?.kind === "done") && work.result !== null;
}

// What a start does besides sending the card. The warning is about a text that changed after somebody approved it.
export function startNotes({ approval, isFixed }: Pick<CardDetailsView, "approval" | "isFixed">, step: Step, name: string, work: CardWork | null): { readonly first: string | null; readonly warning: string | null; readonly notes: readonly string[] } {
  const first: Readonly<Record<Step, string | null>> = {
    Start: `${name} receives this card, and begins when it is free.`,
    "Try again": `Try again sends the card to ${name}${hasTextOfBot(work) ? " with this text" : ""}. A comment that you add before goes too.`,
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
  if (!open) return null;
  return open.kind === "waitsForBot" ? "Cancel the run to change the bot." : "The bot can change when this run ends.";
}

export function removalText(work: CardWork | null): string | null {
  const open = openWork(work);
  if (!open) return null;
  if (open.kind === "waitsForBot") return `${open.bot.name} won't receive it.`;
  return open.kind === "needsUser" ? `The question of ${open.bot.name} is closed.` : `${open.bot.name} goes on working, and its result won't appear on the board.`;
}
