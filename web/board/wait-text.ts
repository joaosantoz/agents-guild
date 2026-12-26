import type { CardAnswer, WaitedCardView } from "../../contract/board.ts";
import type { EndedWaitReason, LineWork } from "../../contract/work.ts";
import { timeText } from "../team/queue-text.ts";
import type { CheckText, LineText } from "./check-text.ts";
import { listedKeys } from "./wait-list.ts";
import type { Step } from "./work.ts";

const cardsText = (numbers: readonly number[], prefix: string): string => (numbers.length === 1 ? `${prefix}-${numbers[0]}` : `${numbers.length} cards`);

const sinceText = (since: number | undefined, now: number): string => (since === undefined ? "" : `since ${timeText(since, now)}`);

export function waitLineText(work: LineWork | null, prefix: string, now: number): LineText | null {
  if (work?.kind === "waitedCardRemoved") return { text: "Needs you", tone: "error" };
  if (work?.kind === "waitEnded") return { text: "Didn't start", tone: "error" };
  if (work?.kind !== "waitsForCards") return null;
  if (!work.missing.length) return { text: `Confirm that ${cardsText(work.toConfirm, prefix)} ${work.toConfirm.length === 1 ? "is" : "are"} done`, tone: "review" };
  return { text: [`Waits for ${cardsText([...work.missing, ...work.toConfirm], prefix)}`, sinceText(work.sinceMilliseconds, now)].filter(Boolean).join(" · "), tone: "waits" };
}

export function endedWaitText(reason: EndedWaitReason, bot: string): string {
  const texts = {
    botRemoved: `${bot} was removed while this card waited.`,
    botBeingRemoved: `${bot} was being removed when the other cards were done.`,
    botChanged: `The card was given to another bot while it waited, so ${bot} doesn't receive it.`,
    startNotAllowed: "A bot started this card, and could no longer start it when the other cards were done. The history says why.",
    startTakenBack: "The bot that started this card lost the permission to start cards while it waited.",
    approvalTaken: "The approval was taken back while this card waited.",
    waitNotSaved: `${bot} stopped to wait for another card, and that wait couldn't begin. The history says why.`,
    notStarted: "The other cards were done, and the app couldn't start this one.",
  } as const;
  return `${texts[reason]} Start it again when it is ready.`;
}

// What Start does with a card that has others missing.
export function startsLaterText(waitsFor: readonly WaitedCardView[], prefix: string, bot: string, step: Step): string | null {
  const missing = waitsFor.filter(({ state }) => state !== "done").map(({ number }) => number);
  return missing.length ? `This card waits for ${cardsText(missing, prefix)}. After ${step}, ${bot} receives it when ${missing.length === 1 ? "it is" : "all of them are"} done.` : null;
}

const changedText = (bot: string): string => `The card changed after Start, and ${bot} will receive the text of Start. To send the new one, cancel and start again.`;

// Each removed card leaves by its own click, and the text of the button says if the card starts after it.
export function withoutText({ number, startsIfRemoved }: WaitedCardView, removed: number, prefix: string): string {
  if (startsIfRemoved) return "Start without it";
  return removed === 1 ? "Go on without it" : `Go on without ${prefix}-${number}`;
}

export function waitText({ work, waitsFor, nowMilliseconds }: Pick<CardAnswer, "work" | "waitsFor" | "nowMilliseconds">, prefix: string): CheckText | null {
  if (!work) return null;
  const { name } = work.bot;
  const none = { time: null, passed: null, warning: null, path: null, command: null, place: null, result: null, output: null, isOutputOpen: false } as const;
  if (work.kind === "waitEnded") return { ...none, title: "This card didn't start", time: timeText(work.endedAtMilliseconds, nowMilliseconds), tone: "error", notes: [endedWaitText(work.reason, name)] };
  if (work.kind !== "waitsForCards" && work.kind !== "waitedCardRemoved") return null;
  const left = waitsFor.filter(({ state }) => state === "missing" || state === "toConfirm").map(({ number }) => number);
  const confirmation = left.length && waitsFor.some(({ state }) => state === "toConfirm") ? " A card that a bot moved to Done waits for your confirmation." : "";
  const changed = work.changedAfterStart ? [changedText(name)] : [];
  if (work.kind === "waitedCardRemoved") {
    const removed = work.removed.map(({ number }) => number);
    const still = left.length ? ` It still waits for ${cardsText(left, prefix)}.` : "";
    return { ...none, title: "This card needs you", tone: "error", notes: [`${listedKeys(removed, prefix)} ${removed.length === 1 ? "was removed before it was" : "were removed before they were"} done.${still}`, ...changed] };
  }
  const waited = [...work.missing, ...work.toConfirm];
  return { ...none, title: `Waits for ${cardsText(waited, prefix)}`, time: sinceText(work.sinceMilliseconds, nowMilliseconds) || null, tone: work.missing.length ? "waits" : "review", notes: [`${name} receives this card when ${waited.length === 1 ? "it is" : "all of them are"} done.${confirmation}`, ...changed] };
}
