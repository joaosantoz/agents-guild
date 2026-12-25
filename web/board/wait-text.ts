import type { CardAnswer, WaitedCardView } from "../../contract/board.ts";
import type { EndedWaitReason, LineWork } from "../../contract/work.ts";
import { timeText } from "../team/queue-text.ts";
import type { CheckText, LineText } from "./check-text.ts";
import { type Names, placeNames } from "./text.ts";

const cardsText = (numbers: readonly number[], prefix: string): string => (numbers.length === 1 ? `${prefix}-${numbers[0]}` : `${numbers.length} cards`);

export function waitLineText(work: LineWork | null, prefix: string): LineText | null {
  if (work?.kind === "waitedCardRemoved") return { text: "Needs you", tone: "error" };
  if (work?.kind === "waitEnded") return { text: "Didn't start", tone: "error" };
  if (work?.kind !== "waitsForCards") return null;
  if (!work.missing.length) return { text: `Confirm that ${cardsText(work.toConfirm, prefix)} ${work.toConfirm.length === 1 ? "is" : "are"} done`, tone: "review" };
  return { text: `Waits for ${cardsText([...work.missing, ...work.toConfirm], prefix)}`, tone: "waits" };
}

export function endedWaitText(reason: EndedWaitReason, bot: string): string {
  const texts = {
    botRemoved: `${bot} was removed while this card waited.`,
    botBeingRemoved: `${bot} was being removed when the other cards were done.`,
    botChanged: `The card was given to another bot while it waited, so ${bot} doesn't receive it.`,
    approvalTaken: "The approval was taken back while this card waited.",
    notStarted: "The other cards were done, and the app couldn't start this one.",
  } as const;
  return `${texts[reason]} Start it again when it is ready.`;
}

// What Start does with a card that has others missing.
export function startsLaterText(waitsFor: readonly WaitedCardView[], prefix: string, bot: string): string | null {
  const missing = waitsFor.filter(({ state }) => state !== "done").map(({ number }) => number);
  return missing.length ? `${bot} receives this card when ${cardsText(missing, prefix)} ${missing.length === 1 ? "is" : "are"} done.` : null;
}

const changedText = (bot: string): string => `The card changed after Start, and ${bot} will receive the text of Start. To send the new one, cancel and start again.`;

function stateText(card: WaitedCardView, botName: Names): string {
  if (card.state === "missing" && card.place === "done") return "in Done, but started again";
  if (card.state === "missing") return `in ${placeNames[card.place]}`;
  return card.state === "toConfirm" ? `moved to Done by ${botName(card.doneBy)}, waits for your confirmation` : card.state;
}

export function waitText({ work, waitsFor, nowMilliseconds }: Pick<CardAnswer, "work" | "waitsFor" | "nowMilliseconds">, prefix: string, botName: Names): CheckText | null {
  if (!work) return null;
  const { name } = work.bot;
  const none = { time: null, passed: null, warning: null, path: null, command: null, folder: null, result: null, output: null, isOutputOpen: false } as const;
  if (work.kind === "waitEnded") return { ...none, title: "This card didn't start", time: timeText(work.endedAtMilliseconds, nowMilliseconds), tone: "error", notes: [endedWaitText(work.reason, name)] };
  if (work.kind !== "waitsForCards" && work.kind !== "waitedCardRemoved") return null;
  const list = waitsFor.map((card) => `${prefix}-${card.number} ${card.title}: ${stateText(card, botName)}`);
  const changed = work.changedAfterStart ? [changedText(name)] : [];
  if (work.kind === "waitedCardRemoved") return { ...none, title: "This card needs you", tone: "error", notes: [`It waits for ${cardsText(work.removed.map(({ number }) => number), prefix)}, removed before the work was done.`, ...list, ...changed] };
  return { ...none, title: `Waits for ${cardsText([...work.missing, ...work.toConfirm], prefix)}`, tone: work.missing.length ? "waits" : "review", notes: [`${name} receives this card when all of them are done.`, ...list, ...changed] };
}
