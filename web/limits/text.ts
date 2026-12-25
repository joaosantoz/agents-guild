import type { LimitOfAgent, LimitOfDelivery, OpenDelivery, QueueView } from "../../contract/queue.ts";
import { atText, momentText } from "../list/time.ts";
import type { Refusal } from "../team/requests.ts";
import { agentName } from "../usage/names.ts";

export type BotLimit = LimitOfDelivery & { readonly delivery: number; readonly nextTryAtMilliseconds: number | null };

// A pause of the team wins, because then nobody goes on by itself.
export function limitOfBot({ pause, bots }: QueueView, bot: number): BotLimit | null {
  const held = pause ? undefined : bots.find((queue) => queue.bot === bot)?.deliveries.find(({ limit }) => limit);
  return held?.limit ? { ...held.limit, delivery: held.id, nextTryAtMilliseconds: held.nextTryAtMilliseconds } : null;
}

const triesText = (next: number | null, now: number): string => (next === null ? "" : ` The app tries again ${atText(next, now)}.`);

export function limitRowText({ moment, untilMilliseconds: until }: LimitOfDelivery, now: number): string {
  if (moment === "trying") return "Trying again";
  if (moment === "soon") return "Goes on soon";
  return until === null ? "Waits for the limit" : `Waits until ${momentText(until, now)}`;
}

export function limitStandText({ of, model, moment, untilMilliseconds: until, nextTryAtMilliseconds: next }: BotLimit, name: string, now: number): string {
  if (moment === "trying") return "Trying again";
  if (moment === "soon") return `The limit ended. ${name} goes on soon.`;
  const limit = of === "model" ? `Waits for the limit of ${model ?? "its model"}` : "Waits for the limit";
  return until === null ? `${limit}.${triesText(next, now)}` : `${limit} until ${momentText(until, now)}`;
}

export type LimitedMessage = { readonly state: string; readonly note: string | null };

const waits = (note: string): LimitedMessage => ({ state: "Waits for the limit", note: note.trim() || null });

export function limitedMessage({ limit, state, nextTryAtMilliseconds: next }: OpenDelivery, name: string, now: number): LimitedMessage | null {
  if (!limit) return null;
  const { moment, untilMilliseconds: until, triedAtMilliseconds: tried } = limit;
  if (moment === "trying") return { state: "Trying again…", note: null };
  if (moment === "soon") return { state: "Goes on soon", note: null };
  if (tried !== null) return waits(`Tried ${atText(tried, now)}.${until === null ? triesText(next, now) : ` The limit now ends ${atText(until, now)}.`}`);
  if (state === "waiting") return waits(until === null ? triesText(next, now) : `It goes out ${atText(until, now)}.`);
  return waits(until === null ? `${name} stopped in the middle.${triesText(next, now)}` : `${name} stopped in the middle and goes on ${atText(until, now)}.`);
}

export const cancelledWait = (atMilliseconds: number, name: string, now: number): LimitedMessage => ({ state: "Not continued", note: `You cancelled the wait ${atText(atMilliseconds, now)}. What ${name} did before stays.` });

// On a card, the bot goes on with the card, whatever part of it was done.
export function limitedCard(delivery: OpenDelivery, name: string, now: number): LimitedMessage | null {
  const { limit } = delivery;
  const isUntried = limit?.moment === "waits" && limit.triedAtMilliseconds === null;
  return isUntried && limit.untilMilliseconds !== null ? waits(`${name} goes on ${atText(limit.untilMilliseconds, now)}.`) : limitedMessage(delivery, name, now);
}

export const limitedCards = ({ bots }: QueueView, own: readonly number[]): readonly number[] => bots.filter(({ bot }) => own.includes(bot)).flatMap(({ deliveries }) => deliveries.flatMap(({ limit, card }) => (limit && card !== undefined ? [card] : [])));

export function limitCallText(limit: BotLimit, name: string, now: number): string {
  if (limit.moment === "trying") return `${name} is trying again.`;
  const text = limitStandText(limit, name, now);
  return limit.moment === "soon" ? text : `${name} w${text.slice(1).replace(/\.?$/, ".")}`;
}

const goOn = (count: number): string => (count === 1 ? "1 bot goes on" : `${count} bots go on`);

// Only the server says that a limit ended. The clock of the page writes the hour and decides nothing.
export function accountNotice({ agent, bots, hasEnded, untilMilliseconds: until, nextTryAtMilliseconds: next }: LimitOfAgent, now: number): string {
  const name = agentName(agent);
  if (hasEnded) return `The limit of ${name} ended. ${goOn(bots.length)} soon.`;
  if (until === null) return `${name} reached its limit and didn't say until when.${triesText(next, now)}`;
  return bots.length ? `${name} reached its limit. ${goOn(bots.length)} ${atText(until, now)}.` : `${name} reached its limit until ${momentText(until, now)}.`;
}

// The server accepts one try of each message, so a click that comes too late has nothing to say: the turn is on the screen.
export function continueProblem(refusal: Refusal | null): string | null {
  if (!refusal || refusal.code === "not_trying") return null;
  return refusal.code === "no_answer" ? "The server didn't answer. It is safe to try again." : refusal.message;
}

export type CancelQuestion = { readonly warning: string; readonly back: string };

type WayToEnd = "cancel" | "giveUp";

// The server ends the card by what was asked: a cancelled message cancels it, and one that is given up fails, unless it stopped at a limit.
export function cardEndText(way: WayToEnd, { limit, waysOut, card }: OpenDelivery, prefix: string): string {
  if (card === undefined || !waysOut.includes(way)) return "";
  const ofGivenUp = limit ? "interrupted" : "failed";
  return ` ${prefix}-${card} ends as ${way === "cancel" ? "cancelled" : ofGivenUp}, and you can try again there.`;
}

export function cancelQuestion(way: WayToEnd, delivery: OpenDelivery, name: string, prefix: string): CancelQuestion | null {
  if (!delivery.limit || (way === "cancel" && delivery.state !== "waiting")) return null;
  const what = way === "cancel" ? "The bot won't receive it." : `${name} doesn't go on with it by itself. What it did before stays.`;
  return { warning: `${what}${cardEndText(way, delivery, prefix)}`, back: "Keep waiting" };
}
