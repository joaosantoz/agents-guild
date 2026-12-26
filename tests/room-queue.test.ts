import assert from "node:assert/strict";
import test from "node:test";
import type { RoomCallView, RoomMessageView, RoomTurnView } from "../contract/rooms.ts";
import { roomLines } from "../web/rooms/lines.ts";
import { queueOf, type RowOf } from "../web/rooms/queue.ts";

const names = ["", "Barnaby", "Juniper", "Odette", "Walter", "Humphrey", "Fern"];
const nameOf = (bot: number) => names[bot] ?? "?";
const calm: RowOf = () => null;
const troubled: RowOf = (bot) => (bot === 1 ? { mark: "asks", text: "Which one?" } : { mark: bot === 2 ? "problem" : "new", text: "Its agent stopped with an error." });
const asking: RowOf = () => ({ mark: "asks", text: "Which one?", hasQuestion: true });
const answering = (bot: number, message = 1): RoomTurnView => ({ bot, message, kind: "answering", untilMilliseconds: null });
const waits = (bot: number, message = 1): RoomTurnView => ({ bot, message, kind: "waits", for: null, untilMilliseconds: null });
const passed = (bot: number, because: Extract<RoomTurnView, { readonly kind: "passed" }>["because"]): RoomTurnView => ({ bot, message: 1, kind: "passed", because });
const of = (turns: readonly RoomTurnView[], rowOf = calm) => queueOf(turns, nameOf, rowOf);
const picturesOf = (turns: readonly RoomTurnView[], rowOf = calm) => queueOf(turns, nameOf, rowOf).pictures.map(({ bot, mark }) => (mark ? `${bot} ${mark}` : `${bot}`));

test("the one that answers has the first text, and the others are counted", () => {
  const queue = queueOf([answering(1), waits(2), waits(3)], nameOf, calm);
  assert.deepEqual([queue.first, queue.needs, queue.hidden, queue.bots], ["Barnaby is answering.", [], 2, 3]);
  assert.deepEqual(queue.pictures.map(({ bot, isAnswering }) => [bot, isAnswering]), [[1, true], [2, false], [3, false]]);
  assert.deepEqual(queueOf([], nameOf, calm), { pictures: [], first: null, needs: [], hidden: 0, hasMore: false, bots: 0, list: [] });
  assert.equal(queueOf([waits(2), answering(1)], nameOf, calm).first, "Barnaby is answering.");
});

test("a bot that needs the user is always visible, with its picture after the four", () => {
  const turns = [answering(1), waits(2), passed(4, "questionOpen"), waits(3), waits(6), waits(5)];
  assert.deepEqual(picturesOf(turns), ["1", "2", "3", "6", "4 asks"]);
  const { needs, hidden } = queueOf(turns, nameOf, calm);
  assert.deepEqual([needs, hidden], [[{ mark: "asks", text: "Walter was passed over: it has a question open." }], 4]);
  assert.deepEqual((["botOff", "botHeld", "noAnswer"] as const).map((because) => picturesOf([passed(4, because)])), [["4 problem"], ["4 problem"], ["4 problem"]]);
});

test("a bot in the queue takes the mark of its row, also when it is the first", () => {
  const { first, needs, pictures, hidden } = queueOf([answering(1), waits(2), waits(3)], nameOf, troubled);
  assert.deepEqual([first, needs.map(({ text }) => text), hidden], ["Barnaby is answering.", ["Barnaby needs you.", "Juniper has a problem: Its agent stopped with an error."], 1]);
  assert.deepEqual(pictures.map(({ bot, mark }) => [bot, mark]), [[1, "asks"], [3, null], [2, "problem"]]);
});

test("three or more that need the user share the second line, and every name is there", () => {
  const { needs, hidden } = queueOf([passed(4, "questionOpen"), passed(5, "botOff"), passed(6, "questionOpen")], nameOf, calm);
  assert.deepEqual([needs[1], needs.length, hidden], [{ mark: "problem", text: "Humphrey and Fern also need you." }, 2, 0]);
  assert.equal(queueOf([1, 2, 3, 4].map((bot) => passed(bot, "questionOpen")), nameOf, calm).needs[1]?.text, "Juniper, Odette and Walter also need you.");
  assert.equal(queueOf([1, 2, 3].map((bot) => passed(bot, "questionOpen")), nameOf, calm).needs[1]?.mark, "asks");
});

test("a text that isn't visible is always in the list, and a mark there has its reason", () => {
  assert.deepEqual([of([answering(1)]).hasMore, of([answering(1), passed(4, "botOff")]).hasMore, of([answering(1), waits(2)]).hasMore], [false, false, true]);
  const three = of([passed(4, "questionOpen"), passed(5, "botOff"), passed(6, "noAnswer")]);
  assert.deepEqual([three.hidden, three.hasMore, three.list[1]?.text], [0, true, "Humphrey was passed over: it is off."]);
  assert.deepEqual([of([answering(1, 1), waits(1, 2)]).hidden, of([answering(1, 1), waits(1, 2)]).hasMore], [0, true]);
  assert.deepEqual(of([answering(1), waits(2)], troubled).list.map(({ text }) => text), ["Barnaby is answering. Barnaby needs you.", "Juniper waits. Juniper has a problem: Its agent stopped with an error."]);
  assert.equal(of([answering(1)], troubled).hasMore, false);
});

test("a bot that is busy with something else has no picture, and one with two turns has one", () => {
  assert.deepEqual(picturesOf([passed(4, "inAnotherTurn"), waits(2)]), ["2"]);
  const { pictures, list, bots } = queueOf([answering(1, 1), waits(1, 2)], nameOf, calm);
  assert.deepEqual([pictures.length, list.map(({ text }) => text), bots], [1, ["Barnaby is answering.", "Barnaby waits."], 1]);
  const both = queueOf([answering(1, 1), { ...passed(1, "questionOpen"), message: 2 }, waits(2)], nameOf, calm);
  assert.deepEqual([both.first, both.needs.map(({ text }) => text), both.pictures[0]?.mark, both.hidden], ["Barnaby is answering.", ["Barnaby was passed over: it has a question open."], "asks", 1]);
});

const now = new Date(2026, 11, 25, 15, 0).getTime();
const callOf = (state: RoomCallView["state"], delivery: number | null = 1): RoomCallView => ({ bot: 2, name: "Juniper", kind: delivery === null ? "over the limit" : "call", delivery, state, reason: null, detail: null });
const messageOf = (id: number, changes: Partial<RoomMessageView> = {}): RoomMessageView => ({ id, atMilliseconds: now, author: { kind: "bot", bot: 1, name: "Barnaby" }, text: "go", quote: null, isContinuation: false, isLastContinuation: false, calls: [], leftWork: [], thread: null, ...changes });
const groups = (...messages: readonly Partial<RoomMessageView>[]) => roomLines(messages.map((message, id) => messageOf(id, message)), now).map(({ isSameWriter }) => isSameWriter);

test("a new day, another writer, a later answer and the message after a call begin a group", () => {
  assert.deepEqual(groups({}, {}, {}), [false, true, true]);
  assert.deepEqual(groups({}, { author: { kind: "bot", bot: 2, name: "Juniper" } }, { author: { kind: "user", name: null } }), [false, false, false]);
  assert.deepEqual(groups({ calls: [callOf("finished")] }, { calls: [callOf("finished")] }), [false, false]);
  assert.deepEqual(groups({}, { calls: [callOf("finished")] }, {}), [false, true, false]);
  assert.deepEqual(groups({}, { isContinuation: true }), [false, false]);
  assert.deepEqual(groups({ atMilliseconds: now - 86_400_000 }, {}), [false, false]);
  const days = roomLines([messageOf(1, { atMilliseconds: now - 86_400_000 }), messageOf(2), messageOf(3)], now).map(({ day }) => day !== null);
  assert.deepEqual(days, [true, true, false]);
});

test("the calls with a problem come after the others, each group in the order of the server", () => {
  const states = ["failed", "arrived", "unconfirmed", "waiting", "interrupted", "cancelled", null] as const;
  const [line] = roomLines([messageOf(1, { calls: [...states.map((state) => callOf(state)), callOf(null, null)] })], now);
  assert.deepEqual(line?.calm.map(({ call }) => call.state), ["arrived", "waiting", "cancelled", null]);
  assert.deepEqual(line?.troubled.map(({ call }) => call.state), ["failed", "unconfirmed", "interrupted", null]);
  assert.deepEqual(line?.troubled.map(({ line: { action } }) => action), ["callAgain", null, null, "call"]);
});

test("a bot whose question is answered in its conversation says so, and leads there", () => {
  assert.deepEqual(of([answering(1)], asking).needs, [{ mark: "asks", text: "Barnaby asks you something.", asker: 1 }]);
  assert.deepEqual(of([passed(4, "questionOpen")], asking).needs, [{ mark: "asks", text: "Walter was passed over: it has a question open.", asker: 4 }]);
  assert.equal(of([passed(4, "botOff")], asking).needs[0]?.asker, undefined);
});
