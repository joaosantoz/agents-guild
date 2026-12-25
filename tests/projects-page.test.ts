import assert from "node:assert/strict";
import test from "node:test";
import type { InboxLineView } from "../contract/inbox.ts";
import { existsIn, firstOf, type Opened, openedAgain, savedOpened, saveOpened } from "../web/conversation/open.ts";
import type { Place } from "../web/inbox/lines.ts";
import { createProjectChoice } from "../web/projects/choice.ts";
import { inboxOf, marksOf, projectOfPlace } from "../web/projects/marks.ts";
import { memory } from "./memory-storage.ts";

const team = (...ids: readonly number[]) => ({ id: "team", projects: ids.map((id) => ({ id })) });
const bots = [{ id: 1, project: 1 }, { id: 2, project: 2 }];
const rooms = [{ id: 7, project: 1, lastMessage: 1 }, { id: 8, project: 2, lastMessage: 1 }];
const failure = (delivery: number, room: number | null) => ({ delivery, room, message: null, reason: "why", text: "text" });
const question = (bot: number): InboxLineView => ({ kind: "question", bot, sinceMilliseconds: 0, address: `t${bot}`, isKnown: true });
const failed = (bot: number): InboxLineView => ({ kind: "failed", bot, sinceMilliseconds: 0, failures: [failure(1, null), failure(2, 7)], lastFailureAtMilliseconds: null });
const inbox = (...lines: readonly InboxLineView[]) => ({ lines, areQuestionsKnown: true, botsWithNameOfUser: [] });
const leadsTo = (place: Place) => projectOfPlace(place, bots, rooms);

test("the first project opens until another is chosen, and a reload opens that one", () => {
  const storage = memory();
  const choice = createProjectChoice(() => storage);
  assert.deepEqual([choice.settle(team()), choice.settle(team(1, 2))], [null, 1]);
  choice.want(2);
  assert.equal(choice.settle(team(1, 2)), 2);
  assert.equal(createProjectChoice(() => storage).settle(team(1, 2)), 2);
  assert.equal(createProjectChoice(() => storage).settle(team(1, 3)), 1);
  assert.equal(createProjectChoice(() => storage).settle({ ...team(1, 2), id: "other" }), 1);
});

test("a choice in one tab doesn't change the project of another tab", () => {
  const storage = memory();
  const [one, other] = [createProjectChoice(() => storage), createProjectChoice(() => storage)];
  one.settle(team(1, 2));
  other.settle(team(1, 2));
  one.want(2);
  assert.deepEqual([one.settle(team(1, 2)), other.settle(team(1, 2))], [2, 1]);
});

test("a project that was just created opens when the page knows it, and the last choice wins", () => {
  const choice = createProjectChoice(memory);
  choice.settle(team(1, 2));
  choice.want(3);
  assert.deepEqual([choice.settle(team(1, 2)), choice.settle(team(1, 2, 3))], [1, 3]);
  choice.want(4);
  choice.want(2);
  assert.deepEqual([choice.settle(team(1, 2, 3)), choice.settle(team(1, 2, 3, 4))], [2, 2]);
});

test("the lines of the Inbox go to the project of their bot", () => {
  const all = inbox(question(1), failed(1), question(2));
  assert.deepEqual([inboxOf(all, bots, 1)?.lines.length, inboxOf(all, bots, 2)?.lines.length, inboxOf(null, bots, 1)], [2, 1, null]);
});

test("each line counts once for its project, and a new room marks it", () => {
  const all = inbox(question(1), failed(1));
  assert.deepEqual(marksOf(1, all, bots, rooms.slice(1)), { waits: 2, hasNew: false });
  assert.deepEqual(marksOf(2, all, bots, rooms.slice(1)), { waits: 0, hasNew: true });
});

test("a place of the Inbox leads to the project of its bot, card or room", () => {
  assert.deepEqual([leadsTo({ kind: "conversation", bot: 2, target: null }), leadsTo({ kind: "card", project: 2, number: 1 }), leadsTo({ kind: "room", room: 8, message: 1 })], [2, 2, 2]);
  assert.deepEqual([leadsTo({ kind: "terminal", address: "t2" }), leadsTo({ kind: "conversation", bot: 9, target: null })], [null, null]);
});

const ofBot = (id: number) => ({ kind: "bot", id, target: null, saved: null, isToWrite: false }) as const;
const ofRoom = (id: number) => ({ kind: "room", id, message: null, isToWrite: false }) as const;

test("the same conversation opened again keeps its opening, and another one begins a new one", () => {
  const first = openedAgain(null, ofBot(1));
  const again = openedAgain(first, { ...ofBot(1), isToWrite: true });
  const room = openedAgain(again, ofRoom(1));
  assert.deepEqual([first, again, room].map(({ opening }: Opened) => opening), [1, 1, 2]);
  assert.equal(openedAgain(room, ofBot(1)).opening, 3);
});

test("a thread and its room are two conversations, and a reload opens the room", () => {
  const room = openedAgain(null, ofRoom(8));
  const thread = openedAgain(room, { ...ofRoom(8), thread: 40 });
  const again = openedAgain(thread, { ...ofRoom(8), thread: 40, message: 41 });
  const back = openedAgain(again, ofRoom(8));
  assert.deepEqual([room, thread, again, back].map(({ opening }: Opened) => opening), [1, 2, 2, 3]);
  const storage = memory();
  saveOpened("team", thread, storage);
  assert.deepEqual(savedOpened("team", storage), { kind: "room", id: 8 });
});

test("a reload opens the last conversation of this team, and without one the first of the list", () => {
  const storage = memory();
  const known = { projects: [{ id: 1 }, { id: 2 }], bots, rooms };
  assert.equal(savedOpened("team", storage), null);
  saveOpened("team", { kind: "room", id: 8 }, storage);
  assert.deepEqual([savedOpened("team", storage), savedOpened("other", storage)], [{ kind: "room", id: 8 }, null]);
  assert.deepEqual([existsIn(known, { kind: "room", id: 8 }), existsIn(known, { kind: "bot", id: 8 }), existsIn(known, null)], [true, false, false]);
  assert.deepEqual([firstOf(known), firstOf({ ...known, rooms: [] }), firstOf({ ...known, rooms: [], bots: [] })], [{ kind: "room", id: 7 }, { kind: "bot", id: 1 }, null]);
});

test("the line of an agent at its limit is in the project of each bot that waits, and counts in none", () => {
  const limit = { kind: "limit", bot: 1, agent: "claude", bots: [1, 3], sinceMilliseconds: 0, nextTryAtMilliseconds: null } as const;
  const atLimit = { lines: [limit], areQuestionsKnown: true, botsWithNameOfUser: [] };
  const all = [{ id: 1, project: 1 }, { id: 2, project: 2 }, { id: 3, project: 3 }];
  assert.deepEqual([1, 2, 3].map((project) => inboxOf(atLimit, all, project)?.lines.length), [1, 0, 1]);
  assert.equal(marksOf(1, atLimit, all, []).waits, 0);
});
