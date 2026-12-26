import type { BackgroundView } from "./background.ts";
import type { TurnView } from "./bot-turn.ts";
import type { BotState } from "./rules.ts";
import type { BotQueue, LimitOfAgent, LimitOfDelivery, OpenDelivery } from "./team-queue.ts";

export const longestLimit = 24 * 60 * 60_000;
export const longestBackground = 60 * 60_000;
export const longestOverdue = 60 * 60_000;

type Bot = { readonly id: number; readonly agent: string; readonly state: Pick<BotState, "kind">; readonly turn: TurnView; readonly background: BackgroundView };
type Delivery = Pick<OpenDelivery, "state" | "waitsBecause" | "nextTryAtMilliseconds"> & { readonly limit?: Pick<LimitOfDelivery, "moment" | "untilMilliseconds"> };
type Queue = Pick<BotQueue, "bot"> & { readonly box: object | null; readonly deliveries: readonly Delivery[] };

export type TeamWork = {
  readonly isPaused: boolean;
  readonly bots: readonly Bot[];
  readonly queues: readonly Queue[];
  readonly limits: readonly Pick<LimitOfAgent, "agent" | "untilMilliseconds">[];
  readonly runsCheck: boolean;
  readonly awakeSinceMilliseconds: number;
  // The question about a limit that the app closes by itself after the hour. Any other question is of the user.
  readonly willCloseQuestion: (bot: number) => boolean;
};

const canGoOn: readonly BotState["kind"][] = ["waiting", "opening", "starting", "ready"];

function isWorking({ turn, background }: Bot, now: number): boolean {
  return turn.kind === "running" || (background.kind === "known" && background.works.some(({ startedAtMilliseconds }) => now - startedAtMilliseconds < longestBackground));
}

// An hour that passed long ago holds nothing: what should have gone by then waits for the user. A computer that slept through it has the time again.
const isExpected = (time: number | null, awakeSince: number, now: number): boolean => time !== null && time - now <= longestLimit && now - Math.max(time, awakeSince) < longestOverdue;

// What waits behind the turn of a bot has no reason of its own: the bot that works is the reason, and one with a question waits for the user.
function goesByItself({ state, waitsBecause, nextTryAtMilliseconds, limit }: Delivery, awakeSince: number, now: number): boolean {
  if (limit) {
    const time = limit.untilMilliseconds ?? nextTryAtMilliseconds;
    return limit.moment === "waits" ? isExpected(limit.untilMilliseconds, awakeSince, now) : time === null || isExpected(time, awakeSince, now);
  }
  if (state === "sending") return true;
  if (state !== "waiting") return state === "arrived" && isExpected(nextTryAtMilliseconds, awakeSince, now);
  if (waitsBecause === null || waitsBecause.kind === "botStarting" || waitsBecause.kind === "modelChange") return true;
  if (waitsBecause.kind === "tooEarly" || waitsBecause.kind === "limitOfPair" || waitsBecause.kind === "waitsTurn") return isExpected(waitsBecause.untilMilliseconds, awakeSince, now);
  return false;
}

export function needsAwake({ isPaused, bots, queues, limits, runsCheck, awakeSinceMilliseconds: awakeSince, willCloseQuestion }: TeamWork, now: number): boolean {
  if (runsCheck || bots.some((bot) => isWorking(bot, now))) return true;
  if (isPaused) return false;
  const going = bots.filter(({ id, state }) => canGoOn.includes(state.kind) || (state.kind === "asking" && willCloseQuestion(id)));
  const isAhead = (time: number | null) => time !== null && time > now && isExpected(time, awakeSince, now);
  if (limits.some(({ agent, untilMilliseconds }) => isAhead(untilMilliseconds) && going.some((bot) => bot.agent === agent))) return true;
  return queues.some(({ bot, box, deliveries }) => box === null && going.some(({ id }) => id === bot) && deliveries.some((delivery) => goesByItself(delivery, awakeSince, now)));
}
