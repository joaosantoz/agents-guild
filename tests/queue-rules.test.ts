import assert from "node:assert/strict";
import test from "node:test";
import type { Author, Delivery } from "../server/core/ports/deliveries.ts";
import { afterEvent, newDelivery } from "../server/core/team/delivery.ts";
import { nextDelivery, type Obstacle, obstacleOf, type Situation } from "../server/core/team/obstacles.ts";
import { pairLimitOf } from "../server/core/team/pairs.ts";
import { isTurnOver } from "../server/core/team/turn-end.ts";

const minute = 60 * 1000;
const hour = 60 * minute;
const user: Author = { kind: "user" };
const bot: Author = { kind: "bot", bot: 7 };
const free = { kind: "free" } as const;
const ready: Situation = { isPaused: false, bot: "ready", openDelivery: null, held: null, hasTypedText: false, terminal: null, status: "idle", failedTurnsInRow: 0 };
const fromBot = newDelivery(5, bot);

function retryingFrom(delivery: Delivery): Delivery {
  const sending = afterEvent(delivery, { kind: "claimed", session: 1, mark: "one" }, 0)?.delivery ?? assert.fail();
  const arrived = afterEvent(sending, { kind: "markFound", mark: "one" }, 0)?.delivery ?? assert.fail();
  return afterEvent(arrived, { kind: "turnRead", mark: "one", turn: { kind: "failed", reason: null, isTemporary: true } }, 0)?.delivery ?? assert.fail();
}

test("each check that fails gives its reason, in this order", () => {
  const steps: readonly (readonly [Partial<Situation>, Obstacle])[] = [
    [{ failedTurnsInRow: 2 }, { kind: "twoFailedTurns" }],
    [{ status: null }, { kind: "unknownStatus" }],
    [{ status: "unknown" }, { kind: "unknownStatus" }],
    [{ status: "blocked" }, { kind: "questionOpen" }],
    [{ status: "working" }, { kind: "working" }],
    [{ terminal: "outlivesItsProgram" }, { kind: "terminal", because: "outlivesItsProgram" }],
    [{ hasTypedText: true }, { kind: "boxMayHaveText", because: "typed text" }],
    [{ held: "stopped" }, { kind: "boxMayHaveText", because: "stopped" }],
    [{ openDelivery: 4 }, { kind: "inAnotherTurn" }],
    [{ bot: "starting" }, { kind: "botStarting" }],
    [{ bot: "off" }, { kind: "botOff" }],
    [{ isPaused: true }, { kind: "paused" }],
  ];
  let situation = ready;
  steps.forEach(([change, expected]) => {
    situation = { ...situation, ...change };
    assert.deepEqual(obstacleOf(fromBot, situation, { kind: "limited", untilMilliseconds: 9 }, 0), expected);
  });
  (["idle", "done", "error"] as const).forEach((status) => assert.equal(obstacleOf(fromBot, { ...ready, status, failedTurnsInRow: 1 }, free, 0), null));
});

test("after two failed turns only the user goes on, and a try in progress isn't stopped by them", () => {
  const situation = { ...ready, failedTurnsInRow: 2 };
  assert.equal(obstacleOf(newDelivery(1, user), situation, free, 0), null);
  assert.deepEqual(obstacleOf(newDelivery(1, { kind: "app" }), situation, free, 0), { kind: "twoFailedTurns" });
  assert.equal(obstacleOf(retryingFrom(fromBot), { ...situation, openDelivery: 5 }, free, minute), null);
});

test("a try waits for its time and for the terminal, and not for the limit of the pair", () => {
  const retrying = retryingFrom(fromBot);
  const situation = { ...ready, openDelivery: 5 };
  const limit = { kind: "limited", untilMilliseconds: hour } as const;
  assert.deepEqual(obstacleOf(retrying, situation, limit, minute - 1), { kind: "tooEarly", untilMilliseconds: minute });
  assert.equal(obstacleOf(retrying, situation, limit, minute), null);
  assert.deepEqual(obstacleOf(retrying, { ...situation, status: "blocked" }, limit, minute), { kind: "questionOpen" });
});

test("the limit of a pair stops a message, and no limit stops none", () => {
  assert.deepEqual(obstacleOf(fromBot, ready, { kind: "limited", untilMilliseconds: 9 }, 0), { kind: "limitOfPair", untilMilliseconds: 9 });
  assert.deepEqual(obstacleOf(fromBot, ready, { kind: "held", sinceMilliseconds: 3 }, 0), { kind: "pairHeld", sinceMilliseconds: 3 });
  assert.equal(obstacleOf(fromBot, ready, { kind: "free" }, 0), null);
});

const choose = (deliveries: readonly Delivery[], obstacles: Readonly<Record<number, Obstacle>> = {}) => nextDelivery(deliveries, ({ id }) => obstacles[id] ?? null)?.id ?? null;

test("the user goes first and then the lowest number, and only the limit of a pair lets another one pass", () => {
  const waiting = [newDelivery(3, bot), newDelivery(2, bot), newDelivery(9, user), newDelivery(8, user)];
  assert.deepEqual([choose(waiting), choose(waiting.slice(0, 2)), choose([])], [8, 2, null]);
  assert.equal(choose(waiting.slice(0, 2), { 2: { kind: "limitOfPair", untilMilliseconds: 9 } }), 3);
  assert.equal(choose(waiting.slice(0, 2), { 2: { kind: "pairHeld", sinceMilliseconds: 9 } }), 3);
  assert.equal(choose(waiting.slice(0, 2), { 2: { kind: "tooEarly", untilMilliseconds: 9 } }), null);
});

test("a turn with an end waits for 2 s without a change, and one without an end for 20 s", () => {
  const stillness = { status: "done", statusChangedAtMilliseconds: 0, conversationChangedAtMilliseconds: 300 } as const;
  const finished = { kind: "finished", answer: "" } as const;
  assert.deepEqual([2299, 2300].map((now) => isTurnOver(finished, stillness, now)), [false, true]);
  assert.deepEqual([20_299, 20_300].map((now) => isTurnOver({ kind: "open" }, stillness, now)), [false, true]);
  assert.equal(isTurnOver(finished, { ...stillness, statusChangedAtMilliseconds: 5000 }, 6999), false);
  (["working", "blocked", "unknown", null] as const).forEach((status) => assert.equal(isTurnOver(finished, { ...stillness, status }, hour), false));
  assert.equal(isTurnOver({ kind: "absent" }, stillness, hour), false);
});

test("the message 61 of a pair in 60 minutes waits until the window has room", () => {
  const sent = Array.from({ length: 60 }, (_, index) => index * 1000).toReversed();
  assert.deepEqual(pairLimitOf(sent.slice(1), null, minute), free);
  assert.deepEqual(pairLimitOf(sent, null, minute), { kind: "limited", untilMilliseconds: hour });
  assert.deepEqual([pairLimitOf(sent, null, hour - 1).kind, pairLimitOf(sent, null, hour).kind], ["limited", "free"]);
});

test("a pair at the limit for a second hour is held until the user lets it go, and then has new hours", () => {
  const sent: number[] = [];
  let now = 0;
  while (pairLimitOf(sent, null, now).kind !== "held" && now < 5 * hour) {
    if (pairLimitOf(sent, null, now).kind === "free") sent.push(now);
    now += 1000;
  }
  assert.deepEqual([sent.length, now < 2 * hour], [120, true]);
  assert.deepEqual(pairLimitOf(sent, { heldAtMilliseconds: now, releasedAtMilliseconds: null }, 9 * hour), { kind: "held", sinceMilliseconds: now });
  const released = { heldAtMilliseconds: now, releasedAtMilliseconds: now };
  assert.equal(pairLimitOf(sent, released, now).kind, "limited");
  assert.equal(pairLimitOf(sent, released, now + hour).kind, "free");
});

const every = (count: number, from: number) => Array.from({ length: count }, (_, index) => from + index * 1000);

test("after the clock went back, the messages dated later don't count, and a pair that writes too much still waits", () => {
  const now = 100 * hour;
  const later = every(120, now + 24 * hour);
  const released = { heldAtMilliseconds: now - 2, releasedAtMilliseconds: now - 1 };
  assert.deepEqual([pairLimitOf(later, released, now), pairLimitOf(later, null, now), pairLimitOf([now + 1, ...every(59, now - minute)], null, now)], [free, free, free]);
  assert.deepEqual(pairLimitOf([...later, ...every(60, now - 30 * minute)], null, now), { kind: "limited", untilMilliseconds: now + 30 * minute });
  assert.deepEqual(pairLimitOf([...later, ...every(119, now - hour), now], null, now), { kind: "held", sinceMilliseconds: now });
});
