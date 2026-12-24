import assert from "node:assert/strict";
import test from "node:test";
import type { RoomCall, RoomCalled, RoomLine } from "../server/core/ports/room-turns.ts";
import { headStart, type RoomClock, turnMilliseconds, turnsIn } from "../server/core/team/room-turns.ts";

const limit = turnMilliseconds;
const counting: RoomClock = { countingSinceMilliseconds: 0, isPaused: false, isConnected: true, workOf: () => null };
const stopped: Partial<RoomClock> = { countingSinceMilliseconds: null };

const called = (bot: number, given: Partial<RoomCalled> = {}, call: Partial<RoomCall> = {}): RoomCalled => ({
  delivery: bot, bot, state: "waiting", sendingAtMilliseconds: null, isBotOn: true, isBotHeld: false, isInAnotherTurn: false,
  calls: [{ message: 7, author: { kind: "user" }, calledAtMilliseconds: 0, position: 0, passedAtMilliseconds: null, ...call }], ...given,
});
const inTurn = (...all: readonly RoomCalled[]): readonly RoomCalled[] => all.map((one, position) => ({ ...one, calls: one.calls.map((call) => ({ ...call, position })) }));
const read = (all: readonly RoomCalled[], now: number, clock: Partial<RoomClock> = {}, line: Partial<RoomLine> = {}) =>
  turnsIn({ room: 1, called: all, lastEndAtMilliseconds: null, lastPassAtMilliseconds: null, lastLateTurn: null, ...line }, { ...counting, ...clock }, now);
const turns = (...given: Parameters<typeof read>) => read(...given).turns.map(({ message, ...turn }) => (assert.equal(message, 7), turn));
const free = (...given: Parameters<typeof read>) => {
  const { waits } = read(...given);
  return given[0].filter(({ state, delivery, isBotOn }) => isBotOn && state === "waiting" && !waits.has(delivery)).map(({ bot }) => bot);
};
const until = (calledAtMilliseconds: number, countingSinceMilliseconds: number) => turns([called(3, {}, { calledAtMilliseconds })], 500, { countingSinceMilliseconds })[0];
const lost = (bot: number, passedAtMilliseconds: number, given: Partial<RoomCalled> = {}) => called(bot, given, { passedAtMilliseconds });

test("bots called together answer one at a time, in the order of the call", () => {
  assert.deepEqual(turns(inTurn(called(3), called(1), called(2)), 5), [
    { bot: 3, kind: "next", untilMilliseconds: limit },
    { bot: 1, kind: "waits", for: 3, untilMilliseconds: limit },
    { bot: 2, kind: "waits", for: 3, untilMilliseconds: limit },
  ]);
  assert.deepEqual(turns(inTurn(called(3, { state: "arrived" }), called(1)), 5), [{ bot: 3, kind: "answering", untilMilliseconds: limit }, { bot: 1, kind: "waits", for: 3, untilMilliseconds: limit }]);
  assert.deepEqual(free(inTurn(called(3), called(1)), 5), [3]);
  assert.deepEqual(free(inTurn(called(3, { state: "sending" }), called(1)), 5), []);
});

test("the calls of all messages of a room are one line, from the oldest call", () => {
  const all = [called(1, {}, { calledAtMilliseconds: 20 }), called(2, {}, { calledAtMilliseconds: 10 })];
  assert.deepEqual(free(all, 30), [2]);
  const joined = { ...called(1), calls: [...called(1, {}, { calledAtMilliseconds: 20 }).calls, ...called(1, {}, { calledAtMilliseconds: 5 }).calls] };
  assert.deepEqual(free([joined, called(2, {}, { calledAtMilliseconds: 10 })], 30), [1]);
});

test("the end of an answer gives the turn to the next bot, with 2 minutes of its own", () => {
  assert.deepEqual(turns(inTurn(called(1), called(2)), 60, {}, { lastEndAtMilliseconds: 50 }), [{ bot: 1, kind: "next", untilMilliseconds: 50 + limit }, { bot: 2, kind: "waits", for: 1, untilMilliseconds: 50 + limit }]);
});

const passed = [["is off", { isBotOn: false }, {}, "botOff"], ["is held", { isBotHeld: true }, {}, "botHeld"], ["has an unconfirmed message", { state: "unconfirmed" }, {}, "botHeld"], ["is in another turn", { isInAnotherTurn: true }, {}, "inAnotherTurn"],
  ["works on something else", {}, { workOf: (bot: number) => (bot === 3 ? "working" : null) }, "inAnotherTurn"], ["has a question open", {}, { workOf: (bot: number) => (bot === 3 ? "asking" : null) }, "questionOpen"]] as const;
passed.forEach(([name, given, clock, because]) => test(`a bot that ${name} loses the turn at once, and takes no time from the next`, () => {
  const all = inTurn(called(3, given), called(1));
  assert.deepEqual(turns(all, 5, clock), [{ bot: 3, kind: "passed", because }, { bot: 1, kind: "next", untilMilliseconds: 5 + limit }]);
  assert.deepEqual(read(all, 5, clock).passes, [3]);
}));

test("a question or work inside the answer to the room doesn't take the turn before the 2 minutes", () => {
  (["working", "asking"] as const).forEach((work) => assert.deepEqual(read(inTurn(called(3, { state: "arrived" }), called(1)), 5, { workOf: () => work }).passes, []));
});

test("after 2 minutes without an answer only one bot loses the turn, and the next one has 2 whole minutes", () => {
  const three = inTurn(called(3), called(1), called(2));
  assert.deepEqual(read(three, limit - 1).passes, []);
  assert.deepEqual(read(three, limit).passes, [3]);
  assert.deepEqual(read(three, 9 * limit).passes, [3]);
  assert.deepEqual(turns(three, 9 * limit).slice(1), [{ bot: 1, kind: "next", untilMilliseconds: 10 * limit }, { bot: 2, kind: "waits", for: 1, untilMilliseconds: 10 * limit }]);
  assert.deepEqual(read(inTurn(called(3, { state: "arrived" }), called(1)), limit).passes, [3]);
  assert.deepEqual(free(inTurn(called(3, { state: "arrived" }), called(1)), limit), [1]);
  assert.deepEqual(read([lost(3, limit), called(1)], 2 * limit - 1, {}, { lastPassAtMilliseconds: limit }).passes, []);
  assert.deepEqual(read([lost(3, limit), called(1)], 2 * limit + headStart, {}, { lastPassAtMilliseconds: limit }).passes, [1]);
});

test("the time counts from the call, from the start of the count or from the end of the pause, the latest one", () => {
  assert.deepEqual([until(100, 400), until(400, 100)], [{ bot: 3, kind: "next", untilMilliseconds: 400 + limit }, { bot: 3, kind: "next", untilMilliseconds: 400 + limit }]);
});

test("while the team is paused, hc is disconnected or nothing counts yet, no bot loses the turn", () => {
  ([stopped, { isPaused: true }, { isConnected: false }] as const).forEach((clock) => {
    assert.deepEqual(read(inTurn(called(4, { isBotOn: false }), called(3), called(1)), 9 * limit, clock).passes, []);
    assert.deepEqual(turns(inTurn(called(3), called(1)), 9 * limit, clock), [{ bot: 3, kind: "waits", for: null, untilMilliseconds: null }, { bot: 1, kind: "waits", for: null, untilMilliseconds: null }]);
    assert.deepEqual(turns(inTurn(called(3, { state: "arrived" }), called(1)), 9 * limit, clock)[1], { bot: 1, kind: "waits", for: 3, untilMilliseconds: null });
  });
});

test("an old status isn't believed without hc", () => {
  const all = inTurn(called(3), called(1));
  assert.equal(turns(all, 5, { workOf: () => "asking", isConnected: false })[0]?.kind, "waits");
});

test("a bot that lost its turn doesn't hold the room again, also with a new call in the same delivery", () => {
  const again = { ...called(3), calls: [...lost(3, 10).calls, ...called(3, {}, { message: 8, calledAtMilliseconds: 20 }).calls] };
  assert.deepEqual(free([again, called(1, {}, { calledAtMilliseconds: 5 })], 30, {}, { lastPassAtMilliseconds: 10 }), [1]);
  assert.deepEqual(read([again], 9 * limit).passes, []);
  assert.deepEqual(free([lost(3, 10, { isBotOn: false }), called(1, {}, { calledAtMilliseconds: 40 })], 50, {}, { lastPassAtMilliseconds: 10 }), [1]);
});

test("bots that lost the turn go one at a time, in the order in which they lost it", () => {
  const two = [lost(1, 20), lost(2, 10)];
  assert.deepEqual(free(two, 30, {}, { lastPassAtMilliseconds: 20 }), [2]);
  assert.deepEqual(read(two, 30, {}, { lastPassAtMilliseconds: 20 }).waits.get(1), { for: 2, untilMilliseconds: 20 + headStart });
  assert.deepEqual(free([lost(1, 20), lost(2, 10, { state: "arrived", sendingAtMilliseconds: 30 })], 31), []);
  assert.deepEqual(free([lost(1, 20), lost(2, 10, { isBotOn: false })], 21, {}, { lastPassAtMilliseconds: 20 }), [1]);
  assert.deepEqual(free(two, 20 + headStart, {}, { lastPassAtMilliseconds: 20 }), [1, 2]);
  assert.deepEqual(free(inTurn(lost(2, 10), lost(1, 10)).toReversed(), 11, {}, { lastPassAtMilliseconds: 10 }), [2]);
});

test("a bot that lost the turn goes before the calls made after the loss, and only for a short time", () => {
  const all = [lost(3, 10), called(1, {}, { calledAtMilliseconds: 100 })];
  assert.deepEqual(free(all, 101), [3]);
  assert.deepEqual(free(all, 99 + headStart), [3]);
  assert.deepEqual(free(all, 100 + headStart), [3, 1]);
  assert.deepEqual(free([lost(3, 10), called(1, {}, { calledAtMilliseconds: 5 })], 11, {}, { lastPassAtMilliseconds: 10 }), [1]);
  assert.deepEqual(free([lost(3, 10), called(1, { state: "arrived" }, { calledAtMilliseconds: 100 })], 101), []);
});

test("an answer after the turn was lost holds the others for 2 minutes at most", () => {
  const all = [lost(3, 10, { state: "arrived", sendingAtMilliseconds: 100 }), called(1, {}, { calledAtMilliseconds: 50 })];
  assert.deepEqual(read(all, 100 + limit - 1).waits.get(1), { for: 3, untilMilliseconds: 100 + limit });
  assert.deepEqual(turns(all, 100 + limit)[0], { bot: 1, kind: "next", untilMilliseconds: 100 + 2 * limit });
  assert.deepEqual(free([lost(3, 200, { state: "arrived", sendingAtMilliseconds: 100 }), called(1)], 201), [1]);
  const ended = (endedAtMilliseconds: number) => turns([called(1)], 4 * limit, {}, { lastLateTurn: { sendingAtMilliseconds: 3 * limit, endedAtMilliseconds } })[0];
  assert.deepEqual([ended(3 * limit + 9), ended(9 * limit)], [{ bot: 1, kind: "next", untilMilliseconds: 4 * limit + 9 }, { bot: 1, kind: "next", untilMilliseconds: 5 * limit }]);
});

test("while a bot answers after it lost the turn, nobody loses one", () => {
  const answering = lost(3, 10, { state: "arrived", sendingAtMilliseconds: 100 });
  assert.deepEqual(read([answering, called(3, { delivery: 9, isInAnotherTurn: true }), called(1)], 101).passes, []);
});

const afterLoss = (given: Partial<RoomCalled>, late: Partial<RoomCalled> = {}) => [lost(3, 10, late), called(1, given, { calledAtMilliseconds: 100 }), called(2, {}, { calledAtMilliseconds: 101 })];

test("the turn doesn't begin earlier because the bot went out, or because a bot that lost its turn can't go anymore", () => {
  const now = 100 + limit + headStart / 2;
  const sent = { state: "sending", sendingAtMilliseconds: now } as const;
  [read(afterLoss({}), now), read(afterLoss(sent), now), read(afterLoss(sent, { isInAnotherTurn: true }), now)].forEach(({ passes }) => assert.deepEqual(passes, []));
  assert.equal(read(afterLoss(sent), now).waits.get(2)?.for, 1);
  assert.deepEqual(read(afterLoss(sent), 100 + limit + headStart).passes, [1]);
});

test("a bot that lost its turn and can't go makes nobody wait", () => {
  assert.deepEqual(free([lost(3, 10, { isBotOn: false }), called(1, {}, { calledAtMilliseconds: 100 })], 101), [1]);
});
