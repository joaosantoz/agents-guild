import type { AppOffReason } from "../ports/sessions.ts";
import { type Delivery, type DeliveryState, type Notice, reasonTexts, type StartEnd } from "../ports/deliveries.ts";
import { inOneLine } from "../ports/one-line.ts";
import { failuresToTell } from "./run-counts.ts";

const toldStates = ["unconfirmed", "failed", "interrupted", "cancelled"] as const satisfies readonly DeliveryState[];
const toldTry = 3;

function kindOf(before: Delivery, after: Delivery, arrivedLate: boolean): Notice["kind"] | null {
  if (arrivedLate) return "arrivedLate";
  if (after.reason?.kind === "cancelledByAuthor") return null;
  if (before.state !== after.state) return toldStates.find((state) => state === after.state) ?? null;
  return before.retries.tries < toldTry && after.retries.tries >= toldTry ? "thirdTry" : null;
}

export function noticeOf(before: Delivery, after: Delivery, arrivedLate: boolean): Notice | null {
  const kind = kindOf(before, after, arrivedLate);
  if (!kind || after.author.kind !== "bot") return null;
  const isOfLaterTry = (kind === "unconfirmed" || after.reason?.kind === "sentAgain") && after.marks.at(-1)?.kind === "goOn";
  return { bot: after.author.bot, delivery: after.id, kind, reason: after.reason, ...(isOfLaterTry && { isOfLaterTry }) };
}

const whatHappened: Readonly<Record<Notice["kind"], string>> = {
  unconfirmed: "is in doubt: it may have arrived. The app doesn't send it again by itself",
  failed: "failed",
  interrupted: "arrived, and its turn was interrupted",
  cancelled: "was cancelled",
  thirdTry: "arrived, and the model failed three times. The app goes on trying",
  arrivedLate: "arrived late, after it was cancelled. If it was sent again, it arrived twice",
};

export const whyOff: Readonly<Record<AppOffReason, string>> = {
  "terminal closed": "somebody closed its terminal",
  "not opened after a limit": "its terminal didn't open again after a limit of the plan",
  "conversation not opened": "the conversation that the user chose didn't open",
  "conversation not chosen": "its folder has old conversations, and the user didn't choose one yet",
  "opened too often": "its terminal opened 3 times in 10 minutes and didn't stay open",
};

export const textOfOff = (name: string, reason: AppOffReason): string => `The app turned ${name} off, because ${whyOff[reason]}. Your messages to ${name} wait until the user turns it on.`;

// The reason is the text of another bot, so it goes only to the user.
export const textOfArchived = (name: string, messages: readonly number[]): string =>
  `The user archived ${name}, so it won't answer ${messages.length === 1 ? "your call" : "your calls"} in the room, in ${messages.length === 1 ? "the message" : "the messages"} ${messages.join(", ")}. Nobody can write to ${name} until the user brings it back.`;

export const textOfStop = (name: string, author: string): string => `${author} stopped ${name}. Your messages to ${name} wait until it is turned on again.`;

const howItEnded: Readonly<Record<string, string>> = {
  done: "is done",
  "not finished": "ended without being finished",
  failed: "failed",
  interrupted: "was interrupted",
  cancelled: "was cancelled",
  "needs user": "waits for an answer of the user. You receive no other message about this start",
};

function textOfWait(bot: string, waitsFor: string, goesOnAfter: string | null): string {
  const words = `"${inOneLine(waitsFor).replaceAll('"', "'")}". These words are of ${bot}.`;
  return goesOnAfter === null ? `waits for ${words} The app doesn't start the card again by itself: start it when it can go on` : `waits for ${goesOnAfter}: ${words} The app starts it again when ${goesOnAfter} is done, so you don't have to`;
}

const helpText = (failures: number): string => `\nThe card failed ${failures} times in a row. Before the next try, ask another bot for help, and change something: don't start it again as it is.`;

// The text of the other bot stays on the card, which says who wrote it. Only what a card waits for comes here, in one short line that can't pass for words of the app.
export function textOfStartEnd({ key, isRemoved, bot, state, reason, waitsFor, goesOnAfter, endedRuns }: StartEnd, team: string): string {
  const how = `${key}, which you started for ${bot}, ${waitsFor === null ? (howItEnded[state] ?? state) : textOfWait(bot, waitsFor, goesOnAfter)}.${reason === null ? "" : `\nReason: ${reason}`}`;
  if (isRemoved) return `${how}\nThe card was removed from the board.`;
  // A run that waits for the user hasn't ended, so the last one that ended is another.
  const failures = state === "needs user" ? null : failuresToTell(endedRuns);
  return `${how}${failures === null ? "" : helpText(failures)}\nTo read the card, run: ${team} board show ${key}`;
}

export function textOfNotice({ kind, reason, isOfLaterTry = false }: Notice, message: number, to: string): string {
  if (isOfLaterTry && kind === "cancelled") return `Your message ${message} to ${to} arrived, and the model failed. The conversation of ${to} isn't the same any more, so the user asked the app to send the message again. The app does it: don't write the message again.`;
  if (kind === "cancelled" && reason?.kind === "sentAgain") return `Your message ${message} to ${to} had no proof that it arrived, so the user asked the app to send it again. The app does it: don't write the message again.`;
  if (isOfLaterTry) return `Your message ${message} to ${to} arrived, and the model failed. The app asked ${to} to go on, and that try is in doubt. The app doesn't try again by itself.`;
  const why = reason && [reasonTexts[reason.kind], reason.detail].filter(Boolean).join(": ");
  return `Your message ${message} to ${to} ${whatHappened[kind]}.${why ? ` Reason: ${why}` : ""}`;
}
