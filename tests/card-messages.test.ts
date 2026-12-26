import assert from "node:assert/strict";
import test from "node:test";
import type { Conversations } from "../server/core/ports/conversations.ts";
import { createBoard } from "../server/core/team/board.ts";
import { createConversation } from "../server/core/team/conversation.ts";
import { linesOf } from "../server/core/team/inbox-lines.ts";
import { reply, started, type World } from "./card-world.ts";
import { complete } from "./delivering-world.ts";

const byUser = { kind: "user" } as const;
const card = { run: 1, project: 1, number: 1, title: "Example", isRemoved: false, part: "card", startedBy: byUser } as const;

const inQueue = (world: World) => world.queue().view().bots.flatMap(({ bot, deliveries }) => (bot === 1 ? deliveries.map(({ state, ofCard }) => [state, ofCard]) : []));

const none = () => assert.fail();

// What the page shows when the file of the conversation has these texts.
async function shown(world: World, texts: readonly string[] = world.terminals.sent.map(({ text }) => text)) {
  const { sessions, queue, questionAnswers } = world.team();
  const conversations: Conversations = {
    find: none, read: none, positionOf: none,
    exists: async () => true,
    readPage: async () => ({ entries: texts.map((text, index) => ({ kind: "received", id: `${index}`, atMilliseconds: 1, text })), older: "a", newer: "b", hasNewer: false, startsAgain: false }),
  };
  const part = await createConversation({ sessions, queue, questionAnswers, programs: new Map([["claude", { conversations }]]) })(1, null, "back");
  assert.ok(typeof part !== "string");
  return part.entries.map((entry) => (entry.kind === "message" ? entry.ofCard : entry.kind));
}

test("a message of a card has the card and who started it, in the queue and in the conversation, and the same text of the user has none", async (context) => {
  const world = await started(context, 2);
  assert.deepEqual(inQueue(world), [["arrived", card], ["waiting", { ...card, run: 2, number: 2 }]]);
  assert.deepEqual(await shown(world), [card]);
  const text = String(world.rows("select text from message where run = 1").flat()[0]);
  world.queue().write({ project: 1, to: [1], text });
  assert.deepEqual(inQueue(world), [["arrived", card], ["waiting", undefined], ["waiting", { ...card, run: 2, number: 2 }]]);
  assert.deepEqual(await shown(world, [text]), ["typed"]);
});

test("each text that the app writes for a card says which part of the run it is", async (context) => {
  const world = await started(context);
  for (const part of ["card", "reminder", "check"] as const) {
    world.write(`update message set run_part = '${part}' where run = 1`);
    assert.deepEqual([inQueue(world), await shown(world)], [[["arrived", { ...card, part }]], [{ ...card, part }]]);
  }
  world.write("update message set run_part = 'answer' where run = 1");
  assert.deepEqual([inQueue(world), await shown(world)], [[["arrived", undefined]], [undefined]], "an answer of the user is a message as any other");
});

test("a message of a run that ended keeps its card, but its cancel ends no card", async (context) => {
  const world = await started(context);
  const cards = () => world.queue().view().bots.flatMap(({ deliveries }) => deliveries.map(({ card: cancelled, ofCard }) => [cancelled, ofCard]));
  world.write("update delivery set state = 'waiting', session = null, mark = null, sending_ms = null, arrived_ms = null");
  assert.deepEqual(cards(), [[1, card]]);
  world.write("update card_run set state = 'done', ended_by = 'user', ended_ms = 5, after_change = (select max(id) from card_change), step = 1");
  assert.deepEqual(cards(), [[undefined, card]]);
});

test("a card that a bot started has its present name, also after the bot was removed", async (context) => {
  const world = await started(context);
  world.write("update card_run set started_by = 2; update bot set name = 'cedar', removed_ms = 1 where id = 2");
  assert.deepEqual(await shown(world), [{ ...card, startedBy: { kind: "bot", bot: 2, name: "cedar" } }]);
});

test("a card that the app started again says so, also when a bot had started it before", async (context) => {
  const world = await started(context);
  const board = createBoard(world.team().board, () => world.clock.now);
  board.create(byUser, { project: 1, title: "Other", details: "", doneWhen: "", priority: null, cardKind: null, bot: null, ideaOf: null });
  assert.equal(world.team().board.setStarter(2, true, 1).kind, "changed");
  world.write("update card_run set started_by = 2");
  world.gives("waiting", "its design", { waitsFor: 2 });
  await world.ends(reply("Later"), complete);
  world.ask({ kind: "move", place: "done", before: null }, 2);
  assert.deepEqual(inQueue(world).map(([, ofCard]) => ofCard), [{ ...card, run: 2, startedBy: { kind: "app" } }]);
});

test("the title is the one of now, and a removed card says so", async (context) => {
  const world = await started(context);
  world.gives("done");
  await world.ends(reply("Ready"), complete);
  world.ask({ kind: "edit", title: "Another name" });
  world.ask({ kind: "remove" });
  assert.deepEqual(await shown(world), [{ ...card, title: "Another name", isRemoved: true }]);
});

test("the Inbox says which card was interrupted when the terminal ended", async (context) => {
  const world = await started(context);
  world.write("update delivery set state = 'interrupted', reason = 'the terminal ended', ended_ms = 5");
  const troubles = world.team().inbox.troubles(world.clock.now);
  assert.deepEqual(troubles.ended.map(({ ofCard }) => ofCard), [card]);
  const bots = [{ id: 1, oldTerminal: null }] as unknown as Parameters<typeof linesOf>[0]["team"]["bots"];
  const lines = linesOf({ team: { bots, queue: { bots: [] } }, calls: [], runQuestions: [], pendingChecks: [], waiting: [], endedWaits: [], troubles, questions: [], areQuestionsKnown: true, shown: () => "" });
  assert.deepEqual(lines.flatMap((line) => (line.kind === "stopped" ? line.interrupted.map(({ ofCard }) => ofCard) : [])), [card]);
});
