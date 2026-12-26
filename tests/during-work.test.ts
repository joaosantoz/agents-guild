import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationEntry } from "../contract/conversation.ts";
import type { OpenDelivery } from "../contract/queue.ts";
import { choiceText, closedBy, createEntered, duringWorkText } from "../web/conversation/during-work.ts";
import { shownOf } from "../web/conversation/text.ts";
import { partedBy } from "../web/conversation/waiting.ts";

const delivery = (id: number, more: Partial<OpenDelivery> = {}): OpenDelivery => ({
  id,
  message: id,
  author: { kind: "user" },
  roomName: null,
  text: "Use blue",
  createdAtMilliseconds: 10,
  state: "waiting",
  waitsBecause: { kind: "working" },
  reason: null,
  tries: 0,
  nextTryAtMilliseconds: null,
  waysOut: ["cancel"],
  ...more,
});
const withAgent = { duringWork: { enteredAtMilliseconds: null }, waysOut: [] };
const inTurn = { duringWork: { enteredAtMilliseconds: 20 }, waysOut: [] };
const entry = (id: number, more: object = {}): ConversationEntry => ({ kind: "message", id: `m${id}`, atMilliseconds: 10, delivery: id, state: "waiting", reason: null, author: { kind: "user" }, message: id, quote: null, text: "Use blue", cutFrom: null, ...more }) as ConversationEntry;
const step = (id: string): ConversationEntry => ({ kind: "step", id, title: "Read a file" }) as ConversationEntry;
const maple = { name: "maple", duringWork: { isClosed: false } };
const closed = { name: "maple", duringWork: { isClosed: true } };
const file = { id: "a", name: "notes.md" } as unknown as NonNullable<OpenDelivery["files"]>[number];
const image = { id: 1, width: 1, height: 1, bytes: 1, isDeleted: false } as unknown as NonNullable<OpenDelivery["images"]>[number];
const queueOf = (more: object) => ({ bot: 1, waiting: 1, deliveries: [delivery(1, more)], box: null, stoppedByFailures: null });
const stateOf = (more: object) => shownOf([entry(1, more)], "maple", 30).map((one) => one.kind === "said" && one.state);

test("a message that the agent has says when it enters, and the others keep the reason of the queue", () => {
  assert.equal(duringWorkText(delivery(1, withAgent), maple, true), "It enters when the tool in use ends.");
  assert.equal(duringWorkText(delivery(1, withAgent), maple, false), "It enters when the tool in use ends.");
  assert.equal(duringWorkText(delivery(1), maple, true), null);
  assert.equal(duringWorkText(delivery(1, { images: [image] }), maple, true), "A message with an image waits until the turn ends.");
  assert.equal(duringWorkText(delivery(1, { files: [file] }), maple, true), "A message with a file waits until the turn ends.");
  assert.equal(duringWorkText(delivery(1, { files: [file] }), closed, true), null);
  assert.equal(duringWorkText(delivery(1, { images: [image] }), maple, false), null);
  assert.equal(duringWorkText(delivery(1, { images: [image] }), closed, true), null);
  assert.equal(duringWorkText(delivery(1, { images: [image] }), { name: "maple" }, true), null);
  assert.equal(duringWorkText(delivery(1, { images: [image], waitsBecause: { kind: "paused" } }), maple, true), null);
  assert.equal(duringWorkText(delivery(1, { images: [image], roomName: "plans" }), maple, true), null);
});

test("a message that entered leaves the end for its place between the steps, also while its delivery is open", () => {
  const entries = [step("a"), entry(1), step("b")];
  assert.deepEqual(partedBy(entries, queueOf(withAgent)).waiting.map(({ delivery: { id } }) => id), [1]);
  const parted = partedBy(entries, queueOf(inTurn));
  assert.deepEqual(parted.waiting, []);
  const shown = shownOf(parted.entries, "maple", 30);
  assert.deepEqual(shown.map(({ kind }) => kind), ["steps", "said", "steps"]);
  assert.equal(shown[1]?.kind === "said" && shown[1].state, "Entered during the work");
  // Until the page read it in the conversation, it stays at the end.
  assert.deepEqual(partedBy([step("a")], queueOf(inTurn)).waiting.map(({ hasArrived }) => hasArrived), [true]);
});

test("after a reload the message still says that it entered, and one that began a turn says nothing", () => {
  assert.deepEqual(stateOf({ state: "finished", enteredTurn: true }), ["Entered during the work"]);
  assert.deepEqual(stateOf({ state: "interrupted", enteredTurn: true }), ["Interrupted"]);
  assert.deepEqual(stateOf({ state: "finished" }), [null]);
});

test("an entry is told once, and never for a message that the page didn't see waiting", () => {
  const look = createEntered();
  assert.deepEqual(look([entry(9, { enteredTurn: true })], [delivery(1, withAgent)]), []);
  assert.deepEqual(look([entry(1, { enteredTurn: true })], []), [1]);
  assert.deepEqual(look([entry(1, { enteredTurn: true })], []), []);
  assert.deepEqual(look([], [delivery(2, withAgent)]), []);
  assert.deepEqual(look([], [delivery(2, inTurn)]), [2]);
});

test("one message in doubt says that the way is closed, and the profile says it while it lasts", () => {
  const deliveries = [delivery(1), delivery(2, { state: "unconfirmed", roomName: "plans" }), delivery(3, { state: "unconfirmed" }), delivery(4, { state: "unconfirmed" })];
  assert.equal(closedBy(deliveries, closed, true), 3);
  assert.equal(closedBy(deliveries, maple, true), null);
  assert.equal(closedBy(deliveries, closed, false), null);
  assert.deepEqual([choiceText(closed, true).isWarning, choiceText(closed, false).isWarning, choiceText(maple, true).isWarning], [true, false, false]);
  assert.match(choiceText(maple, true).text, /^They enter when the tool in use ends/);
  assert.equal(choiceText(maple, false).text, "They wait until the turn ends.");
});
