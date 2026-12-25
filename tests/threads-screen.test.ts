import assert from "node:assert/strict";
import test from "node:test";
import type { InboxLineView } from "../contract/inbox.ts";
import type { RoomMessageView, RoomView } from "../contract/rooms.ts";
import type { ErrorAnswer } from "../contract/requests.ts";
import { busyIn, placeOfRoom, placeOfThread } from "../web/rooms/place.ts";
import { roomRequests } from "../web/rooms/requests.ts";
import { isNew, isThreadNew, see, seeShown, seeThread } from "../web/rooms/seen.ts";
import { callsText } from "../web/rooms/text.ts";
import { repliesText, stateOfThread, threadLinks } from "../web/rooms/threads.ts";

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

const storageOf = () => {
  const saved = new Map<string, string>();
  return { getItem: (key: string) => saved.get(key) ?? null, setItem: (key: string, value: string) => void saved.set(key, value) };
};

test("while a thread is open, its room loses the mark only if nothing of the room itself is left to see", () => {
  const storage = storageOf();
  const inThread = { isShown: true, isVisible: true, isInThread: true };
  assert.equal(seeShown({ id: 1, lastMessage: 5, lastThreadMessage: 9 }, inThread, storage), false);
  see({ id: 1, lastMessage: 5 }, storage);
  assert.equal(seeShown({ id: 1, lastMessage: 5, lastThreadMessage: 9 }, inThread, storage), true);
  assert.equal(isNew({ id: 1, lastMessage: 5, lastThreadMessage: 9 }, storage), false);
});

const answersOf = (bots: readonly number[]) => callsText({ bots, absent: null }, nameOf, () => false, true);

test("the line below the field says that a thread gives only itself to who answers", () => {
  assert.equal(answersOf([1]), "Will answer here: maple. It receives only this thread.");
  assert.equal(answersOf([1, 2]), "Will answer here: maple, pebble. They receive only this thread. This calls 2 bots, and each one spends a turn.");
  assert.equal(answersOf([]), "No bot will answer.");
});

const messageOf = (id: number, thread: RoomMessageView["thread"] = null): RoomMessageView => ({ id, atMilliseconds: 0, author: { kind: "bot", bot: 1, name: "maple" }, text: "m", quote: null, isContinuation: false, isLastContinuation: false, calls: [], leftWork: [], thread });

test("only a message with a thread has its line, with a name that says whose it is", () => {
  const links = threadLinks([messageOf(4), messageOf(5, { messages: 1, lastMessage: 9, lastAtMilliseconds: at(11, 25, 9, 11) }), messageOf(6, { messages: 0, lastMessage: 8, lastAtMilliseconds: 0 })], { room: busy(1), lines: [], nameOf, now, isNew: ({ first }) => first === 5 });
  assert.deepEqual([...links.keys()], [5, 6]);
  assert.equal(plain(links.get(5)?.label ?? ""), "Open the thread of maple: 1 reply, the last at 9:11 AM");
  assert.deepEqual([links.get(5)?.isNew, links.get(5)?.state?.text, links.get(6)?.label, links.get(6)?.isNew], [true, "maple is answering", "Open the thread of maple", false]);
});

test("a thread reads and writes by its first message, tells what it brought, and says when it left the room", async () => {
  const asked: string[] = [];
  let answer: object = { first: messageOf(5), messages: [], hasMore: false };
  let status = 200;
  const requests = roomRequests((path) => {
    asked.push(path);
    return Promise.resolve(new Response(JSON.stringify(answer), { status }));
  });
  const firsts: number[] = [];
  let gone = 0;
  const thread = placeOfThread(5, requests, { onFirst: ({ id }) => void firsts.push(id), onGone: () => (gone += 1) });
  await thread.messages(5, { after: 7 });
  await thread.calls("go");
  await thread.send({ id: "a", text: "go", bots: [] });
  await placeOfRoom(1, requests).calls("go");
  assert.deepEqual(asked, ["/api/rooms/messages/5/thread/messages?after=7", "/api/rooms/messages/5/thread/calls", "/api/rooms/messages/5/thread/messages", "/api/rooms/1/calls"]);
  assert.deepEqual([firsts, gone], [[5], 0]);
  status = 404;
  answer = { error: { code: "message_not_found", message: "gone" } } satisfies ErrorAnswer;
  await thread.messages(5, null);
  status = 500;
  answer = { error: { code: "failed", message: "later" } };
  await thread.messages(5, null);
  assert.deepEqual([firsts, gone], [[5], 1]);
});

test("a thread shows its own turns and calls, and none when nobody is called there", () => {
  const room = { ...busy(1), openCalls: [], turns: [], project: 1, name: "Harvest", members: [], lastMessage: 9, lastLine: null, lastCall: 0, lastThreadMessage: 9 };
  assert.deepEqual([busyIn(room, 5).turns.length, busyIn(room, 5).openCalls.length, busyIn(room, 6), busyIn(room, null)], [1, 3, { openCalls: [], turns: [] }, room]);
});
