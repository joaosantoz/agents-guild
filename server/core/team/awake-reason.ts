import type { BackgroundView } from "./background.ts";
import type { TurnView } from "./bot-turn.ts";
import type { BotState } from "./rules.ts";
import type { BotQueue, LimitOfAgent, LimitOfDelivery, OpenDelivery } from "./team-queue.ts";

export const longestLimit = 24 * 60 * 60_000;
export const longestBackground = 60 * 60_000;

type Bot = { readonly id: number; readonly agent: string; readonly state: Pick<BotState, "kind">; readonly turn: TurnView; readonly background: BackgroundView };
type Delivery = Pick<OpenDelivery, "state" | "waitsBecause" | "nextTryAtMilliseconds"> & { readonly limit?: Pick<LimitOfDelivery, "moment" | "untilMilliseconds"> };
type Queue = Pick<BotQueue, "bot"> & { readonly box: object | null; readonly deliveries: readonly Delivery[] };

export type TeamWork = {
  readonly isPaused: boolean;
  readonly bots: readonly Bot[];
  readonly queues: readonly Queue[];
  readonly limits: readonly Pick<LimitOfAgent, "agent" | "untilMilliseconds">[];
  readonly runsCheck: boolean;
};

const canGoOn: readonly BotState["kind"][] = ["waiting", "opening", "starting", "ready"];

function isWorking({ turn, background }: Bot, now: number): boolean {
  return turn.kind === "running" || (background.kind === "known" && background.works.some(({ startedAtMilliseconds }) => now - startedAtMilliseconds < longestBackground));
}

const isWithinDay = (time: number | null, now: number): boolean => time !== null && time - now <= longestLimit;

// What waits behind the turn of a bot has no reason of its own: the bot that works is the reason, and one with a question waits for the user.
function goesByItself({ state, waitsBecause, nextTryAtMilliseconds, limit }: Delivery, now: number): boolean {
  if (limit) return limit.moment !== "waits" || isWithinDay(limit.untilMilliseconds, now);
  if (state === "sending") return true;
  if (state !== "waiting") return state === "arrived" && isWithinDay(nextTryAtMilliseconds, now);
  if (waitsBecause === null || waitsBecause.kind === "botStarting") return true;
  if (waitsBecause.kind === "tooEarly" || waitsBecause.kind === "limitOfPair" || waitsBecause.kind === "waitsTurn") return isWithinDay(waitsBecause.untilMilliseconds, now);
  return false;
}

export function needsAwake({ isPaused, bots, queues, limits, runsCheck }: TeamWork, now: number): boolean {
  if (runsCheck || bots.some((bot) => isWorking(bot, now))) return true;
  if (isPaused) return false;
  const going = bots.filter(({ state }) => canGoOn.includes(state.kind));
  if (limits.some(({ agent, untilMilliseconds }) => isWithinDay(untilMilliseconds, now) && going.some((bot) => bot.agent === agent))) return true;
  return queues.some(({ bot, box, deliveries }) => box === null && going.some(({ id }) => id === bot) && deliveries.some((delivery) => goesByItself(delivery, now)));
}
