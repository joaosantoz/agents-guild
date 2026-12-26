import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationEntry } from "../contract/conversation.ts";
import { approvedText, approverName, endOf, placeOf, waitTexts } from "../web/board/recorded.ts";
import { entryOf } from "../web/conversation/target.ts";

const names = (bot: number) => ["", "ant"][bot] ?? "a removed bot";
const written = (id: string, delivery: number, message: number | null): ConversationEntry => ({ kind: "message", id, atMilliseconds: 0, text: "yes", hiddenCharacters: 0, delivery, state: "answered", author: { kind: "user" }, message, quote: null }) as unknown as ConversationEntry;

test("the card says each reason why a recorded approval still waits", () => {
  const [changed, unsure] = ["The card changed after you wrote this.", "It isn't sure that you wrote about ONE-2."];
  assert.deepEqual([waitTexts(["cardChanged"], "ONE-2"), waitTexts(["noKey"], "ONE-2"), waitTexts(["noKey", "cardChanged"], "ONE-2")], [[changed], [unsure], [changed, unsure]]);
});

test("the first line says who approved, also when nobody did", () => {
  assert.equal(approvedText(null, names), "Not approved.");
  assert.equal(approvedText({ author: { kind: "user" } }, names), "Approved by you.");
  assert.equal(approvedText({ author: { kind: "bot", bot: 1 } }, names), "Approved by ant.");
  assert.equal(approverName({ kind: "user" }, names), "you");
});

test("the question is the last paragraph of a long answer, whole, and says if there is more before it", () => {
  assert.deepEqual(endOf("Can I\nstart?"), { end: "Can I\nstart?", hasMore: false });
  assert.deepEqual(endOf("\nI read it.\n \nTwo ways.\n\nCan I\nstart?\n\n"), { end: "Can I\nstart?", hasMore: true });
});

test("the link goes to the conversation of the bot that recorded it, to the room or to the thread, and nowhere when that is gone", () => {
  const here = { bots: [{ id: 3 }], rooms: [{ id: 5 }] };
  const direct = { room: null, thread: null, recordedBy: 3, message: 9 };
  assert.deepEqual(placeOf(direct, here), { kind: "bot", bot: 3, message: 9 });
  assert.deepEqual(placeOf({ ...direct, room: 5, thread: 7 }, here), { kind: "room", room: 5, thread: 7, message: 9 });
  assert.deepEqual([placeOf({ ...direct, recordedBy: 5 }, here), placeOf({ ...direct, room: 3 }, here)], [null, null]);
});

test("a message is found by its own number when nobody knows its delivery", () => {
  const entries = [written("a", 9, 1), written("b", 2, null), written("c", 3, 9)];
  assert.equal(entryOf(entries, { delivery: null, what: "message", message: 9 }), "c");
  assert.equal(entryOf(entries, { delivery: 9, what: "message" }), "a");
  assert.equal(entryOf(entries, { delivery: null, what: "message" }), null);
});
