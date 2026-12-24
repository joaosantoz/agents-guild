import assert from "node:assert/strict";
import test from "node:test";
import type { TurnCall } from "../server/core/ports/room-turns.ts";
import { turnMilliseconds, turnsOf } from "../server/core/team/room-turns.ts";

const limit = turnMilliseconds;
const call = (bot: number, given: Partial<TurnCall> = {}): TurnCall => ({ bot, state: "waiting", endedAtMilliseconds: null, isOldestOfDelivery: true, isBotOn: true, isBotHeld: false, isInAnotherTurn: false, ...given });
const turns = (calls: readonly TurnCall[], now: number, countingSince: number | null = 0, writtenAtMilliseconds = 0) =>
  turnsOf({ room: 1, message: 7, writtenAtMilliseconds, calls }, countingSince, now).map(({ message, ...turn }) => (assert.equal(message, 7), turn));

test("bots called together answer one at a time, in the order of the call", () => {
  assert.deepEqual(turns([call(3), call(1), call(2)], 5), [
    { bot: 3, kind: "next", untilMilliseconds: limit },
    { bot: 1, kind: "waits", for: 3, untilMilliseconds: limit },
    { bot: 2, kind: "waits", for: 3, untilMilliseconds: limit },
  ]);
  assert.deepEqual(turns([call(3, { state: "arrived" }), call(1)], 5), [{ bot: 3, kind: "answering", untilMilliseconds: limit }, { bot: 1, kind: "waits", for: 3, untilMilliseconds: limit }]);
  assert.deepEqual(turns([call(3), call(1, { state: "arrived" }), call(2)], 5)[2], { bot: 2, kind: "waits", for: 3, untilMilliseconds: limit });
  assert.deepEqual(turns([call(3, { state: "sending" }), call(1)], 5)[0]?.kind, "answering");
});

test("the end of an answer gives the turn to the next bot, with 2 minutes of its own", () => {
  (["finished", "failed", "interrupted", "cancelled"] as const).forEach((state) =>
    assert.deepEqual(turns([call(3, { state, endedAtMilliseconds: 50 }), call(1), call(2)], 60), [{ bot: 1, kind: "next", untilMilliseconds: 50 + limit }, { bot: 2, kind: "waits", for: 1, untilMilliseconds: 50 + limit }]));
});

const passed = [["is off", { isBotOn: false }, "botOff"], ["is held", { isBotHeld: true }, "botHeld"], ["has an unconfirmed message", { state: "unconfirmed" }, "botHeld"], ["is in another turn", { isInAnotherTurn: true }, "inAnotherTurn"]] as const;
passed.forEach(([name, given, because]) => test(`a bot that ${name} is passed at once, and takes no time from the next`, () => {
  assert.deepEqual(turns([call(3, given), call(1)], 5), [{ bot: 3, kind: "passed", because }, { bot: 1, kind: "next", untilMilliseconds: limit }]);
}));

test("after 2 minutes without an answer the next one goes, and the time of each comes after the one before", () => {
  const three = [call(3), call(1), call(2)];
  assert.deepEqual(turns(three, limit - 1).map(({ kind }) => kind), ["next", "waits", "waits"]);
  assert.deepEqual(turns(three, limit), [{ bot: 3, kind: "passed", because: "noAnswer" }, { bot: 1, kind: "next", untilMilliseconds: 2 * limit }, { bot: 2, kind: "waits", for: 1, untilMilliseconds: 2 * limit }]);
  assert.deepEqual(turns(three, 3 * limit).map(({ kind }) => kind), ["passed", "passed", "passed"]);
  assert.deepEqual(turns([call(3, { state: "arrived" }), call(1)], limit), [{ bot: 3, kind: "answering", untilMilliseconds: limit }, { bot: 1, kind: "next", untilMilliseconds: 2 * limit }]);
  assert.deepEqual(turns([call(3, { state: "finished", endedAtMilliseconds: 9 * limit }), call(1)], limit), [{ bot: 1, kind: "next", untilMilliseconds: 2 * limit }]);
});

test("with the first of three bots silent, the second has 2 whole minutes, and the third doesn't go with it", () => {
  const three = [call(3), call(1), call(2)];
  assert.deepEqual(turns(three, limit + 1).slice(1), [{ bot: 1, kind: "next", untilMilliseconds: 2 * limit }, { bot: 2, kind: "waits", for: 1, untilMilliseconds: 2 * limit }]);
  assert.deepEqual(turns(three, 2 * limit - 1).slice(1).map(({ kind }) => kind), ["next", "waits"]);
  assert.deepEqual(turns(three, 2 * limit).slice(1), [{ bot: 1, kind: "passed", because: "noAnswer" }, { bot: 2, kind: "next", untilMilliseconds: 3 * limit }]);
  assert.deepEqual(turns([call(3), call(1, { state: "finished", endedAtMilliseconds: limit + 30 }), call(2)], limit + 40)[1], { bot: 2, kind: "next", untilMilliseconds: 2 * limit + 30 });
});

test("the time counts from the message or from the start of the count, the later one", () => {
  assert.deepEqual(turns([call(3)], 500, 400, 100), [{ bot: 3, kind: "next", untilMilliseconds: 400 + limit }]);
  assert.deepEqual(turns([call(3)], 500, 100, 400), [{ bot: 3, kind: "next", untilMilliseconds: 400 + limit }]);
  assert.deepEqual(turns([call(3, { state: "finished", endedAtMilliseconds: 50 }), call(1)], 500, 400), [{ bot: 1, kind: "next", untilMilliseconds: 400 + limit }]);
});

test("while nothing counts, no bot is next and no time passes, but a bot that can't answer still has its reason", () => {
  assert.deepEqual(turns([call(3), call(4, { isBotOn: false }), call(1)], 9 * limit, null), [{ bot: 3, kind: "waits", for: null, untilMilliseconds: null }, { bot: 4, kind: "passed", because: "botOff" }, { bot: 1, kind: "waits", for: null, untilMilliseconds: null }]);
  assert.deepEqual(turns([call(3, { state: "arrived" }), call(1)], 9 * limit, null), [{ bot: 3, kind: "answering", untilMilliseconds: null }, { bot: 1, kind: "waits", for: 3, untilMilliseconds: null }]);
});

test("a later call of the same delivery isn't shown, but the bots called after it still wait", () => {
  assert.deepEqual(turns([call(3, { isOldestOfDelivery: false }), call(1)], 5), [{ bot: 1, kind: "waits", for: 3, untilMilliseconds: limit }]);
});
