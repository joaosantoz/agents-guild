import type { NoMessageBox } from "../agents/view.ts";
import type { Delivery, Held } from "../ports/deliveries.ts";
import type { ReportedStatus } from "../ports/terminals.ts";
import { isWaitingToTryAgain } from "./delivery.ts";
import type { ModelHold } from "./model-hold.ts";
import type { PairLimit } from "./pairs.ts";
import type { TurnWait } from "./room-turns.ts";
import { hasStopped } from "./turn-end.ts";
import type { LimitWait } from "./usage-limits.ts";

export const mostFailuresInRow = 2;

export type Situation = {
  readonly isPaused: boolean;
  readonly bot: "off" | "starting" | "ready";
  readonly openDelivery: number | null;
  readonly held: Held | null;
  readonly hasTypedText: boolean;
  readonly terminal: NoMessageBox | "anotherTerminal" | null;
  readonly status: ReportedStatus["state"] | null;
  readonly failedTurnsInRow: number;
  readonly modelHold?: ModelHold | null;
};

export type Obstacle =
  | { readonly kind: "paused" | "botOff" | "botStarting" | "inAnotherTurn" | "working" | "questionOpen" | "unknownStatus" | "twoFailedTurns" }
  | { readonly kind: "boxMayHaveText"; readonly because: NonNullable<Situation["held"]> }
  | { readonly kind: "terminal"; readonly because: NonNullable<Situation["terminal"]> }
  | { readonly kind: "tooEarly"; readonly untilMilliseconds: number }
  | ({ readonly kind: "limit" } & LimitWait)
  | { readonly kind: "limitOfPair"; readonly untilMilliseconds: number }
  | { readonly kind: "pairHeld"; readonly sinceMilliseconds: number }
  | ({ readonly kind: "waitsTurn" } & TurnWait)
  | ({ readonly kind: "modelChange" } & ModelHold);

function obstacleOfBot({ isPaused, bot, openDelivery, held, hasTypedText, terminal, status, modelHold }: Situation, delivery: Delivery): Obstacle | null {
  if (isPaused) return { kind: "paused" };
  if (bot !== "ready") return { kind: bot === "off" ? "botOff" : "botStarting" };
  if (openDelivery !== null && openDelivery !== delivery.id) return { kind: "inAnotherTurn" };
  if (held) return { kind: "boxMayHaveText", because: held };
  if (hasTypedText) return { kind: "boxMayHaveText", because: "typed text" };
  if (terminal) return { kind: "terminal", because: terminal };
  if (status === "working") return { kind: "working" };
  if (status === "blocked") return { kind: "questionOpen" };
  if (!hasStopped(status)) return { kind: "unknownStatus" };
  return modelHold ? { kind: "modelChange", ...modelHold } : null;
}

function obstacleOfPair(limit: PairLimit): Obstacle | null {
  if (limit.kind === "free") return null;
  return limit.kind === "held" ? { kind: "pairHeld", sinceMilliseconds: limit.sinceMilliseconds } : { kind: "limitOfPair", untilMilliseconds: limit.untilMilliseconds };
}

export function obstacleOf(delivery: Delivery, situation: Situation, limit: PairLimit, now: number, turn: TurnWait | null = null, wait: LimitWait | null = null): Obstacle | null {
  const ofBot = obstacleOfBot(situation, delivery);
  if (ofBot) return ofBot;
  const { nextAtMilliseconds: next } = delivery.retries;
  const isTry = isWaitingToTryAgain(delivery);
  if (!isTry && delivery.author.kind !== "user" && situation.failedTurnsInRow >= mostFailuresInRow) return { kind: "twoFailedTurns" };
  if (wait) return { kind: "limit", ...wait };
  if (next !== null && now < next) return { kind: "tooEarly", untilMilliseconds: next };
  if (isTry) return null;
  return turn ? { kind: "waitsTurn", ...turn } : obstacleOfPair(limit);
}

const letsOthersPass: readonly Obstacle["kind"][] = ["limitOfPair", "pairHeld", "waitsTurn", "limit"];
const isFromUser = ({ author }: Delivery): number => Number(author.kind === "user");

export function firstInLine(waiting: readonly Delivery[], obstacleFor: (delivery: Delivery) => Obstacle | null): { readonly delivery: Delivery; readonly obstacle: Obstacle | null } | null {
  const inOrder = waiting.toSorted((one, other) => Number(other.goesFirst ?? false) - Number(one.goesFirst ?? false) || isFromUser(other) - isFromUser(one) || one.id - other.id);
  return inOrder.map((delivery) => ({ delivery, obstacle: obstacleFor(delivery) })).find(({ obstacle }) => !obstacle || !letsOthersPass.includes(obstacle.kind)) ?? null;
}

export function nextDelivery(waiting: readonly Delivery[], obstacleFor: (delivery: Delivery) => Obstacle | null): Delivery | null {
  const first = firstInLine(waiting, obstacleFor);
  return first && !first.obstacle ? first.delivery : null;
}
