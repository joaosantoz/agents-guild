import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationEntry, SentState } from "../contract/conversation.ts";
import type { BotQueue, OpenDelivery } from "../contract/queue.ts";
import { createSeen } from "../web/conversation/seen.ts";
import { linesOf, shownOf } from "../web/conversation/text.ts";
import { partedBy } from "../web/conversation/waiting.ts";
import { sendsWith } from "../web/suggestions/enter.ts";

const now = new Date(2026, 4, 6, 14, 32).getTime();
const day = 24 * 60 * 60_000;
const message = (delivery: number, state: SentState = "finished", atMilliseconds = now): ConversationEntry => ({ kind: "message", id: `m${delivery}`, atMilliseconds, text: `the whole text ${delivery}`, cutFrom: null, author: { kind: "user" }, delivery, message: delivery, quote: null, state });
const reply = (id: string, atMilliseconds = now): ConversationEntry => ({ kind: "reply", id, atMilliseconds, text: id, cutFrom: null, message: 1 });
const step = (id: string): ConversationEntry => ({ kind: "step", id, atMilliseconds: now, title: id });
const open = (id: number, state: OpenDelivery["state"], changes: Partial<OpenDelivery> = {}): OpenDelivery => ({ id, message: id, author: { kind: "user" }, roomName: null, text: `the start ${id}`, createdAtMilliseconds: now, state, waitsBecause: null, reason: null, tries: 0, nextTryAtMilliseconds: null, waysOut: [], ...changes });
const queue = (...deliveries: readonly OpenDelivery[]): BotQueue => ({ bot: 1, waiting: 0, deliveries, box: null, stoppedByFailures: null });
const parted = (entries: readonly ConversationEntry[], ...deliveries: readonly OpenDelivery[]) => {
  const { entries: own, waiting } = partedBy(entries, queue(...deliveries));
  return [own.map(({ id }) => id), waiting.map(({ text, hasArrived }) => [text, hasArrived])];
};

test("a message that waits is only at the end, with its whole text when the conversation has it", () => {
  assert.deepEqual(parted([message(1), message(2, "waiting"), reply("a")], open(2, "waiting"), open(3, "waiting")), [["m1", "a"], [["the whole text 2", false], ["the start 3", false]]]);
  assert.deepEqual(partedBy([message(1)], null), { entries: [message(1)], waiting: [] });
});

test("a message that arrives never leaves the screen, and its old state doesn't show", () => {
  assert.deepEqual(parted([message(1)], open(2, "arrived")), [["m1"], [["the start 2", true]]]);
  assert.deepEqual(parted([message(2, "waiting")], open(2, "arrived")), [["m2"], []]);
  const [shown] = shownOf(partedBy([message(2, "waiting")], queue(open(2, "arrived"))).entries, "maple", 0);
  assert.equal(shown?.kind === "said" && shown.state, null);
});

test("a message that the app will try again keeps its buttons after it arrived", () => {
  assert.deepEqual(parted([message(2, "arrived")], open(2, "arrived", { waysOut: ["tryNow", "giveUp"] })), [[], [["the whole text 2", false]]]);
});

test("the day appears when it changes, the first new answer has its line, and the steps of a bot stay near its text", () => {
  const entries = shownOf([message(1, "finished", now - day), step("s"), reply("a", now - day), message(2), reply("b"), reply("c")], "maple", 0);
  const lines = linesOf(entries, "b", now);
  assert.deepEqual(lines.map(({ day: shown }) => shown), ["Yesterday", null, null, "Today", null, null]);
  assert.deepEqual(lines.map(({ isFirstNew }) => isFirstNew), [false, false, false, false, true, false]);
  assert.deepEqual(lines.map(({ isSameWriter }) => isSameWriter), [false, false, true, false, false, true]);
});

test("the bubble knows who wrote it", () => {
  const typed: ConversationEntry = { kind: "typed", id: "t", atMilliseconds: now, text: "t", cutFrom: null };
  assert.deepEqual(shownOf([message(1), typed, reply("a")], "maple", 0).map((one) => one.kind === "said" && [one.isFromBot, one.by, one.from]), [[false, "user", "You"], [false, "user", "Typed in the terminal"], [true, "self", "maple"]]);
});

test("an answer is told as seen once, only when the page shows it, and again after a failure", async () => {
  const asked: unknown[] = [];
  let isOk = false;
  const see = createSeen(async (path, body) => {
    asked.push([path, body]);
    return new Response(null, { status: isOk ? 204 : 500 });
  }, 7);
  const answer = { entry: "a", atMilliseconds: 5 };
  await see(answer, { isLooking: false, hasEntry: () => true });
  await see(answer, { isLooking: true, hasEntry: () => false });
  await see(null, { isLooking: true, hasEntry: () => true });
  assert.deepEqual(asked, []);
  await see(answer, { isLooking: true, hasEntry: (entry) => entry === "a" });
  isOk = true;
  await see(answer, { isLooking: true, hasEntry: () => true });
  await see(answer, { isLooking: true, hasEntry: () => true });
  assert.deepEqual(asked, [["/api/team/bots/7/seen", { atMilliseconds: 5 }], ["/api/team/bots/7/seen", { atMilliseconds: 5 }]]);
});

test("Enter sends, and a new line, a letter being composed, a taken key and a touch keyboard don't", () => {
  const key = { key: "Enter", shiftKey: false, altKey: false, metaKey: false, ctrlKey: false, isComposing: false, keyCode: 13, defaultPrevented: false };
  const sends = (changes: Partial<typeof key>, isTouch = false) => sendsWith({ ...key, ...changes }, isTouch);
  assert.deepEqual([sends({}), sends({ ctrlKey: true }), sends({ metaKey: true }), sends({ metaKey: true }, true)], [true, true, true, true]);
  assert.deepEqual([{ shiftKey: true }, { altKey: true }, { isComposing: true }, { keyCode: 229 }, { defaultPrevented: true }, { key: "a" }, { isComposing: true, metaKey: true }].map((changes) => sends(changes)), Array.from({ length: 7 }, () => false));
  assert.equal(sends({}, true), false);
});

test("an answered question is part of the conversation, at its time", () => {
  const answered: ConversationEntry = { kind: "answered", id: "q", atMilliseconds: now, from: "page", parts: [{ question: "Which?", answer: "red, blue" }] };
  const lines = linesOf(shownOf([reply("a", now - day), answered, reply("b")], "maple", now), null, now);
  assert.deepEqual(lines.map(({ entry, day: shown }) => [entry.kind, shown]), [["said", "Yesterday"], ["answered", "Today"], ["said", null]]);
  const [, line] = lines;
  assert.deepEqual(line?.entry.kind === "answered" && line.entry.past.parts, [{ question: "Which?", answers: ["red, blue"] }]);
});
