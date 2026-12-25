import assert from "node:assert/strict";
import test from "node:test";
import type { InboxLineView } from "../contract/inbox.ts";
import type { RoomView } from "../contract/rooms.ts";
import { isNew, isThreadNew, see, seeThread } from "../web/rooms/seen.ts";
import { repliesText, stateOfThread } from "../web/rooms/threads.ts";

const now = new Date(2026, 11, 25, 15, 0).getTime();
const at = (...time: readonly [number, number, number, number]) => new Date(2026, ...time).getTime();
const plain = (text: string) => text.replaceAll(/\s/g, " ");
const names = ["", "maple", "pebble", "walnut"];
const nameOf = (bot: number) => names[bot] ?? "?";
const sinceMilliseconds = 1;

const asks = (bot: number, thread?: number): InboxLineView => ({ kind: "asks", bot, call: bot, calls: 1, paragraph: "Which one?", place: { kind: "room", room: 1, delivery: null, message: 9, ...(thread && { thread }) }, sinceMilliseconds });
const ended = (thread?: number, room = 1) => ({ delivery: 1, room, message: 9, reason: "why", text: "go", ...(thread && { thread }) });
const failed = (bot: number, thread?: number, room = 1): InboxLineView => ({ kind: "failed", bot, failures: [ended(thread, room)], lastFailureAtMilliseconds: null, sinceMilliseconds });
const interrupted = (bot: number, thread: number): InboxLineView => ({ kind: "stopped", bot, inDoubt: [], interrupted: [ended(thread)], box: null, waiting: 0, sinceMilliseconds });
const callOf = (bot: number) => ({ bot, delivery: bot, message: 9, state: "waiting", waitingMessages: 1, reason: null, detail: null }) as const;
const busy = (...answering: readonly number[]): Pick<RoomView, "id" | "openThreads"> => ({
  id: 1,
  openThreads: [{ first: 5, openCalls: [callOf(1), callOf(2), callOf(2)], turns: answering.map((bot) => ({ bot, message: 9, kind: "answering", untilMilliseconds: null })) }],
});
const quiet = { id: 1, openThreads: [] };

test("the link of a thread says how many replies it has and when the last came", () => {
  assert.equal(plain(repliesText({ messages: 3, lastAtMilliseconds: at(11, 25, 9, 6) }, now)), "3 replies, the last at 9:06 AM");
  assert.equal(plain(repliesText({ messages: 1, lastAtMilliseconds: at(11, 25, 9, 11) }, now)), "1 reply, the last at 9:11 AM");
  assert.equal(plain(repliesText({ messages: 2, lastAtMilliseconds: at(11, 24, 9, 6) }, now)), "2 replies, the last on Dec 24, 9:06 AM");
  assert.equal(repliesText({ messages: 0, lastAtMilliseconds: 0 }, now), "Open thread");
});

test("a thread shows only its first state: who asks, who didn't answer, who answers, who waits", () => {
  const text = (lines: readonly InboxLineView[], room = busy(1)) => stateOfThread(5, room, lines, nameOf)?.text ?? null;
  assert.equal(text([failed(2, 5), asks(1, 5)]), "maple asks you");
  assert.equal(text([asks(1, 5), asks(2, 5), asks(3, 5)]), "maple and 2 more ask you");
  assert.deepEqual([text([failed(2, 5)]), text([interrupted(3, 5)])], ["pebble didn't answer", "walnut didn't answer"]);
  assert.deepEqual([text([]), text([], busy(1, 2))], ["maple is answering", "maple and 1 more are answering"]);
  assert.equal(text([], busy()), "maple and 1 more wait");
  assert.equal(text([], quiet), null);
});

test("what happens in the room, in another room or in another thread isn't a state of this one", () => {
  assert.equal(stateOfThread(5, quiet, [asks(1), asks(1, 6), failed(1), failed(1, 6), failed(1, 5, 2)], nameOf), null);
  assert.equal(stateOfThread(6, busy(1), [], nameOf), null);
});

test("a message in a thread marks the room too, and each keeps its own mark until it is seen", () => {
  const saved = new Map<string, string>();
  const storage = { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) };
  const room = { id: 1, lastMessage: 5, lastThreadMessage: 9 };
  const thread = { first: 5, lastMessage: 9 };
  see({ id: 1, lastMessage: 5 }, storage);
  assert.equal(isNew(room, storage), true);
  see(room, storage);
  assert.deepEqual([isNew(room, storage), isThreadNew(thread, storage)], [false, true]);
  seeThread(thread, storage);
  assert.deepEqual([isThreadNew(thread, storage), isThreadNew({ first: 5, lastMessage: 10 }, storage), isThreadNew({ first: 1, lastMessage: 9 }, storage)], [false, true, true]);
});
