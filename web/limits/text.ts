import type { LimitOfAgent, LimitOfDelivery, OpenDelivery, QueueView } from "../../contract/queue.ts";
import type { BotView, TeamView } from "../../contract/team.ts";
import { atText, momentText } from "../list/time.ts";
import type { Refusal } from "../team/requests.ts";
import { agentName } from "../usage/names.ts";

export type BotLimit = LimitOfDelivery & { readonly nextTryAtMilliseconds: number | null };

// While the team is paused or the bot is off, the bot doesn't go on by itself, whatever the hour is.
export type Hold = { readonly isPaused: boolean; readonly isOff: boolean };

export function holdOf(isPaused: boolean, bot: Pick<BotView, "state"> | undefined): Hold | null {
  const isOff = bot?.state.kind === "off";
  return isPaused || isOff ? { isPaused, isOff } : null;
}

const onlyAfter = ({ isPaused, isOff }: Hold, turnOn = "turn it on"): string => `only after you ${[...(isOff ? [turnOn] : []), ...(isPaused ? ["resume the messages"] : [])].join(" and ")}.`;

// A pause of the team wins, because then nobody goes on by itself.
export function limitOfBot({ pause, bots }: QueueView, bot: number): BotLimit | null {
  const queue = pause ? undefined : bots.find((one) => one.bot === bot);
  const held = queue?.deliveries.find(({ limit }) => limit);
  if (held?.limit) return { ...held.limit, nextTryAtMilliseconds: held.nextTryAtMilliseconds };
  return queue?.laterLimit ? { ...queue.laterLimit, nextTryAtMilliseconds: null } : null;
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

function heldMessage({ moment, untilMilliseconds: until, triedAtMilliseconds: tried }: LimitOfDelivery, goesOn: string, now: number): LimitedMessage {
  const isOver = moment === "soon";
  const notes = [tried === null ? null : `Tried ${atText(tried, now)}.`, isOver || until === null ? null : `The limit ends ${atText(until, now)}.`, goesOn];
  return { state: isOver ? "The limit ended" : "Waits for the limit", note: notes.filter(Boolean).join(" ") };
}

export function limitedMessage({ limit, state, nextTryAtMilliseconds: next }: OpenDelivery, name: string, now: number, hold: Hold | null): LimitedMessage | null {
  if (!limit) return null;
  const { moment, untilMilliseconds: until, triedAtMilliseconds: tried } = limit;
  if (moment === "trying") return { state: "Trying again…", note: null };
  if (hold) return heldMessage(limit, state === "waiting" ? `It goes out ${onlyAfter(hold, `turn ${name} on`)}` : `${name} goes on ${onlyAfter(hold)}`, now);
  if (moment === "soon") return { state: "Goes on soon", note: null };
  if (tried !== null) return waits(`Tried ${atText(tried, now)}.${until === null ? triesText(next, now) : ` The limit now ends ${atText(until, now)}.`}`);
  if (state === "waiting") return waits(until === null ? triesText(next, now) : `It goes out ${atText(until, now)}.`);
  return waits(until === null ? `${name} stopped in the middle.${triesText(next, now)}` : `${name} stopped in the middle and goes on ${atText(until, now)}.`);
}

export const cancelledWait = (atMilliseconds: number, name: string, now: number): LimitedMessage => ({ state: "Not continued", note: `You cancelled the wait ${atText(atMilliseconds, now)}. What ${name} did before stays.` });

// On a card, the bot goes on with the card, whatever part of it was done.
export function limitedCard(delivery: OpenDelivery, name: string, now: number, hold: Hold | null): LimitedMessage | null {
  const { limit } = delivery;
  if (limit && hold && limit.moment !== "trying") return heldMessage(limit, `${name} goes on ${onlyAfter(hold)}`, now);
  const isUntried = limit?.moment === "waits" && limit.triedAtMilliseconds === null;
  return isUntried && limit.untilMilliseconds !== null ? waits(`${name} goes on ${atText(limit.untilMilliseconds, now)}.`) : limitedMessage(delivery, name, now, hold);
}

// What the board says of each card whose bot is at a limit.
export function limitedCards({ queue, bots }: TeamView, project: number | null): ReadonlyMap<number, string> {
  const own = new Map(bots.filter((bot) => bot.project === project).map((bot) => [bot.id, bot]));
  const textOf = (bot: number, moment: LimitOfDelivery["moment"]): string => {
    if (moment !== "soon") return "Waits for the limit";
    return holdOf(queue.pause !== null, own.get(bot)) ? "The limit ended" : "Goes on soon";
  };
  return new Map(queue.bots.filter(({ bot }) => own.has(bot)).flatMap(({ bot, deliveries }) => deliveries.flatMap(({ limit, card }) => (limit && card !== undefined ? [[card, textOf(bot, limit.moment)] as const] : []))));
}

export function limitCallText(limit: BotLimit, name: string, now: number, hold: Hold | null): string {
  if (limit.moment === "trying") return `${name} is trying again.`;
  if (hold) {
    if (limit.moment === "soon") return `The limit ended. ${name} goes on ${onlyAfter(hold)}`;
    return `${name} waits for the limit${limit.untilMilliseconds === null ? "" : ` until ${momentText(limit.untilMilliseconds, now)}`}, and goes on ${onlyAfter(hold)}`;
  }
  const text = limitStandText(limit, name, now);
  return limit.moment === "soon" ? text : `${name} w${text.slice(1).replace(/\.?$/, ".")}`;
}

const goOn = (count: number): string => (count === 1 ? "1 bot goes on" : `${count} bots go on`);

// By the delivery, because the row of a bot can show something else, such as an answer that nobody saw.
export function limitCalls({ queue, bots }: TeamView, now: number): ReadonlyMap<number, string> {
  return new Map(queue.bots.flatMap(({ bot, deliveries }) => {
    const view = bots.find(({ id }) => id === bot);
    return deliveries.flatMap(({ id, limit, nextTryAtMilliseconds }) => (limit && view ? [[id, limitCallText({ ...limit, nextTryAtMilliseconds }, view.name, now, holdOf(queue.pause !== null, view))] as const] : []));
  }));
}

// The bots of a limit that go on when it ends.
export const goingOn = ({ queue, bots }: TeamView, limited: readonly number[]): number => limited.filter((id) => !holdOf(queue.pause !== null, bots.find((bot) => bot.id === id))).length;

// Only the server says that a limit ended. The clock of the page writes the hour and decides nothing.
export function accountNotice({ agent, hasEnded, untilMilliseconds: until, nextTryAtMilliseconds: next }: LimitOfAgent, going: number, now: number): string {
  const name = agentName(agent);
  if (hasEnded) return `The limit of ${name} ended.${going ? ` ${goOn(going)} soon.` : ""}`;
  if (until === null) return `${name} reached its limit and didn't say until when.${going ? triesText(next, now) : ""}`;
  return going ? `${name} reached its limit. ${goOn(going)} ${atText(until, now)}.` : `${name} reached its limit until ${momentText(until, now)}.`;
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
