import assert from "node:assert/strict";
import test from "node:test";
import type { InboxLineView } from "../contract/inbox.ts";
import { withOpen, withoutOpen } from "../web/conversation/open.ts";
import type { Place } from "../web/inbox/lines.ts";
import { waitingText } from "../web/inbox/tabs.ts";
import { createProjectChoice } from "../web/projects/choice.ts";
import { elsewhereOf, inboxOf, marksOf, optionText, projectOfPlace } from "../web/projects/marks.ts";
import { memory } from "./memory-storage.ts";

const team = (...ids: readonly number[]) => ({ id: "team", projects: ids.map((id) => ({ id })) });
const bots = [{ id: 1, project: 1 }, { id: 2, project: 2 }];
const rooms = [{ id: 7, project: 1, lastMessage: 1 }, { id: 8, project: 2, lastMessage: 1 }];
const failure = (delivery: number, room: number | null) => ({ delivery, room, message: null, reason: "why", text: "text" });
const question = (bot: number): InboxLineView => ({ kind: "question", bot, sinceMilliseconds: 0, address: `t${bot}`, isKnown: true });
const failed = (bot: number): InboxLineView => ({ kind: "failed", bot, sinceMilliseconds: 0, failures: [failure(1, null), failure(2, 7)], lastFailureAtMilliseconds: null });
const inbox = (...lines: readonly InboxLineView[]) => ({ lines, areQuestionsKnown: true, botsWithNameOfUser: [] });
const leadsTo = (place: Place) => projectOfPlace(place, bots, rooms);
const conversation = (bot: number, opening: number) => ({ bot, opening, target: null, saved: null });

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

test("the tabs count only the lines of the chosen project", () => {
  const all = inbox(question(1), failed(1), question(2));
  const own = (project: number) => [waitingText(inboxOf(all, bots, project), "chats"), waitingText(inboxOf(all, bots, project), "rooms")];
  assert.deepEqual([own(1), own(2), inboxOf(null, bots, 1)], [["2 wait for you", "1 waits for you"], ["1 waits for you", null], null]);
});

test("a line that counts in both tabs counts once for its project", () => {
  const all = inbox(question(1), failed(1));
  assert.deepEqual(marksOf(1, all, bots, rooms.slice(1)), { waits: 2, hasNew: false });
  assert.deepEqual(marksOf(2, all, bots, rooms.slice(1)), { waits: 0, hasNew: true });
});

test("the choice says what waits in the other projects", () => {
  const lantern = { id: 2, name: "Lantern", waits: 1, hasNew: true };
  const quarry = { id: 3, name: "Quarry", waits: 2, hasNew: false };
  const quiet = { id: 4, name: "Harbor", waits: 0, hasNew: false };
  assert.deepEqual([lantern, quarry, quiet].map((one) => optionText(one.name, one)), ["Lantern (1 waits for you, new)", "Quarry (2 wait for you)", "Harbor"]);
  assert.deepEqual(elsewhereOf([lantern, quiet]), { where: "In Lantern", waits: "1 waits for you", hasNew: true });
  assert.deepEqual(elsewhereOf([lantern, quarry]), { where: "In other projects", waits: "3 wait for you", hasNew: true });
  assert.deepEqual(elsewhereOf([{ ...quiet, hasNew: true }]), { where: "In Harbor", waits: null, hasNew: true });
  assert.equal(elsewhereOf([quiet]), null);
});

test("a place of the Inbox leads to the project of its bot, card or room", () => {
  assert.deepEqual([leadsTo({ kind: "conversation", bot: 2, target: null }), leadsTo({ kind: "card", project: 2, number: 1 }), leadsTo({ kind: "room", room: 8, message: 1 })], [2, 2, 2]);
  assert.deepEqual([leadsTo({ kind: "terminal", address: "t2" }), leadsTo({ kind: "conversation", bot: 9, target: null })], [null, null]);
});

test("each project keeps its own conversation, and one that was closed begins again", () => {
  const both = withOpen(withOpen(new Map(), 1, conversation(1, 1)), 2, conversation(2, 2));
  const changed = withOpen(both, 1, conversation(3, 3));
  assert.deepEqual([...changed.values()], [conversation(3, 1), conversation(2, 2)]);
  const closed = withoutOpen(changed, 1);
  assert.deepEqual([...closed], [[2, conversation(2, 2)]]);
  assert.equal(withOpen(closed, 1, conversation(1, 4)).get(1)?.opening, 4);
});

test("the line of an agent at its limit is in the project of each bot that waits, and counts in none", () => {
  const limit = { kind: "limit", bot: 1, agent: "claude", bots: [1, 3], sinceMilliseconds: 0, nextTryAtMilliseconds: null } as const;
  const atLimit = { lines: [limit], areQuestionsKnown: true, botsWithNameOfUser: [] };
  const all = [{ id: 1, project: 1 }, { id: 2, project: 2 }, { id: 3, project: 3 }];
  assert.deepEqual([1, 2, 3].map((project) => inboxOf(atLimit, all, project)?.lines.length), [1, 0, 1]);
  assert.deepEqual([marksOf(1, atLimit, all, []).waits, waitingText(atLimit, "chats")], [0, null]);
});
