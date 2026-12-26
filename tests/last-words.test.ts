import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { Entry } from "../server/core/ports/conversations.ts";
import { createLastWords, lastWordsIn, longestWords } from "../server/core/team/last-words.ts";
import { createReminderClock } from "../server/core/team/own-reminders.ts";
import { began, reply, started, toTodo, type World } from "./card-world.ts";
import { complete } from "./delivering-world.ts";

const quiet = 26_000;
const minute = 60_000;
const header = (mark: string) => `<guild id="${mark}" from="team">\nx\n</guild>`;
const at = (id: number) => ({ id: String(id), atMilliseconds: id });
const received = (id: number, mark: string, changes: { readonly enteredTurn?: true } = {}): Entry => ({ kind: "received", ...at(id), text: header(mark), ...changes });
const said = (id: number, text: string): Entry => ({ kind: "reply", ...at(id), text });
const end = (id: number): Entry => ({ kind: "ended", ...at(id), how: "complete", reason: null, isTemporary: false });
const words = (...entries: readonly Entry[]) => lastWordsIn(entries, { mark: "m2", marksOfOthers: ["other"] });
const written = (id: number, text: string, isCut = false) => ({ kind: "written", text, atMilliseconds: id, isCut });

test("the last words are the last reply after the last message of the run, also in a later turn of its own", () => {
  assert.deepEqual(words(said(1, "before"), received(2, "m2"), said(3, "first"), said(4, " second\n"), end(5)), written(4, "second"));
  assert.deepEqual(words(received(2, "m2"), said(3, "first"), end(4), { kind: "began", ...at(5) }, said(6, "it ended"), end(7)), written(6, "it ended"));
  assert.deepEqual(words(received(2, "m2"), end(3), received(4, "own"), said(5, "not ready"), end(6)), written(5, "not ready"));
  assert.deepEqual(words(received(2, "m2"), said(3, "first"), end(4), { kind: "received", ...at(5), text: `why ${header("quoted")}?` }, said(6, "it failed"), end(7)), written(6, "it failed"));
  assert.deepEqual(words(received(2, "m2"), said(3, "first"), end(4), { kind: "received", ...at(5), text: "typed" }, said(6, "answer"), end(7)), written(6, "answer"));
});

test("what the bot said about another card isn't of the run, unless that message entered its turn", () => {
  assert.deepEqual(words(received(2, "m2"), said(3, "first"), end(4), received(5, "other"), said(6, "of another card"), end(7)), written(3, "first"));
  assert.deepEqual(words(received(2, "m2"), end(4), received(5, "other"), said(6, "of another card"), end(7)), { kind: "nothing" });
  assert.deepEqual(words(received(2, "m2"), said(3, "first"), received(4, "other", { enteredTurn: true }), said(5, "both"), end(6)), written(5, "both"));
});

test("a turn without words says so, and a conversation without the message can't be read", () => {
  assert.deepEqual(words(said(1, "before"), received(2, "m2"), said(3, " \n"), end(4)), { kind: "nothing" });
  assert.deepEqual([words(), words(received(1, "m1"), said(2, "older"), end(3))], [{ kind: "notReadable" }, { kind: "notReadable" }]);
});

const long = (text: string) => words(received(2, "m2"), said(3, text), end(4));

test("a very long text keeps its start, whole characters only", () => {
  assert.deepEqual(long("a".repeat(longestWords)), written(3, "a".repeat(longestWords)));
  assert.deepEqual(long("a".repeat(longestWords + 1)), written(3, "a".repeat(longestWords), true));
  const half = long(`${"a".repeat(longestWords - 1)}😀`);
  assert.ok(half.kind === "written" && half.isCut && half.text.isWellFormed());
});

const silentRun = { run: 1, key: "ONE-1", bot: 1, session: 1, delivery: 1, startedAtMilliseconds: 1, endedAtMilliseconds: 2, stopAskedAtMilliseconds: null, wasReminded: true, allowsWorktree: false, agent: "claude", folder: "/fake", conversation: null, mark: "m2", marksOfOthers: [] };

test("a message that isn't found, an agent without conversations and a reading that never ends give no words", async () => {
  const limits: (() => void)[] = [];
  const reader = (find: () => Promise<null>) =>
    createLastWords({
      programs: new Map([["claude", { conversations: { find } as never }]]),
      now: () => 1,
      after: (_milliseconds, giveUp) => {
        limits.push(giveUp);
        return () => undefined;
      },
      onError: () => assert.fail(),
    });
  const missing = reader(async () => null);
  assert.deepEqual([await missing(silentRun), await missing({ ...silentRun, agent: "other" })], [{ kind: "notReadable" }, { kind: "notReadable" }]);
  const asked = reader(() => new Promise<never>(() => undefined))(silentRun);
  limits.forEach((giveUp) => giveUp());
  assert.deepEqual(await asked, { kind: "notReadable" });
});

async function reminded(context: TestContext): Promise<World> {
  const world = await started(context, 1, { reminds: true });
  await world.ends(reply("Of the card"), complete);
  await world.advance(quiet);
  await receives(world);
  return world;
}

async function receives(world: World): Promise<void> {
  await world.look(1);
  world.receives(1);
  await world.look(1);
}

const onCard = (world: World) => world.team().works.works({ project: 1 })[0]?.question.lastWords;
const inInbox = (world: World) => world.questions()[0]?.lastWords;
const textOf = (saw: ReturnType<typeof inInbox>) => (saw?.kind === "written" ? [saw.text.length, saw.isCut] : saw);

test("the card and the Inbox have the last words, and the Inbox only their start", async (context) => {
  const world = await reminded(context);
  await world.ends(reply("x".repeat(400)), complete);
  await world.advance(quiet);
  assert.equal(world.state(), "needs user");
  assert.deepEqual([textOf(onCard(world) ?? undefined), textOf(inInbox(world))], [[400, false], [300, true]]);
  assert.equal(world.answer("Go on").kind, "answered");
  assert.deepEqual([onCard(world), world.rows("select words, words_text, words_ms from card_run")], [null, [[null, null, null]]]);
});

test("a blank reply after the last words doesn't hide them", async (context) => {
  const world = await reminded(context);
  await world.ends(reply("No access"), reply("\n\n"), complete);
  await world.advance(quiet);
  assert.deepEqual(textOf(inInbox(world)), ["No access".length, false]);
});

test("the marks of another card come with the silent run, and the ones of an ordinary message don't", async (context) => {
  const world = await started(context, 2, { reminds: true });
  await world.ends(complete);
  world.fromUser("hello", 1);
  await receives(world);
  await world.ends(complete);
  const { board } = world.team();
  const others = world.rows("select mark.text from mark join delivery on delivery.id = mark.delivery join message on message.id = delivery.message where message.run = 2").flat();
  assert.deepEqual([others.length, board.silentRuns().find(({ run }) => run === 1)?.marksOfOthers], [1, others]);
});

test("the words are of the turn after the reminder, not of the one before it", async (context) => {
  const world = await reminded(context);
  await world.ends(complete);
  await world.advance(quiet);
  assert.deepEqual([onCard(world), inInbox(world)], [{ kind: "nothing" }, { kind: "nothing" }]);
});

test("the words of a turn that began by itself or by a reminder of the bot are the last ones", async (context) => {
  const world = await reminded(context);
  await world.ends(reply("I wait"), complete);
  world.goesOn(began);
  await world.ends(reply("It passed"), complete);
  await world.advance(quiet);
  assert.deepEqual(textOf(inInbox(world)), ["It passed".length, false]);

  const own = await reminded(context);
  const clock = createReminderClock({ store: own.team().ownReminders, now: () => own.clock.now, after: own.after, onSent: own.queue().changed, onError: (error) => assert.fail(String(error)) });
  context.after(clock.stop);
  own.team().ownReminders.add({ session: 1, text: "Look", afterMilliseconds: 15 * minute, most: 3 }, own.clock.now);
  clock.look();
  await own.ends(reply("I look later"), complete);
  await own.advance(15 * minute);
  await receives(own);
  await own.ends(reply("Not ready yet"), complete);
  await own.advance(quiet);
  assert.deepEqual([own.state(), textOf(inInbox(own))], ["needs user", ["Not ready yet".length, false]]);
});

test("a conversation that can't be read still asks the user, and says so", async (context) => {
  const world = await reminded(context);
  await world.ends(reply("I stopped"), complete);
  world.broken.conversations = true;
  await world.advance(quiet);
  assert.deepEqual([world.state(), onCard(world), inInbox(world)], ["needs user", { kind: "notReadable" }, { kind: "notReadable" }]);
});

test("a question of the bot has no last words, and neither has a card that left Doing", async (context) => {
  const asks = await reminded(context);
  asks.gives("needs user", "Which one?");
  await asks.ends(reply("I asked"), complete);
  assert.deepEqual([asks.state(), onCard(asks), inInbox(asks)], ["needs user", null, undefined]);
  const moved = await reminded(context);
  await moved.ends(reply("I stopped"), complete);
  moved.ask(toTodo);
  await moved.advance(quiet);
  assert.deepEqual([moved.run(), onCard(moved)], [[["not finished", null, "app"]], null]);
});

test("a bot that begins again while its words are read isn't put in the Inbox", async (context) => {
  const world = await reminded(context);
  await world.ends(reply("I stopped"), complete);
  const { find } = world.conversations;
  let reads = 0;
  world.conversations.find = async (...asked) => {
    reads += 1;
    world.status(1, "working");
    return find(...asked);
  };
  await world.advance(quiet);
  assert.ok(reads > 0);
  assert.equal(world.state(), "open");
  world.conversations.find = find;
  world.status(1, "done");
  await world.advance(quiet);
  assert.equal(world.state(), "needs user");
});

test("words that are read while another turn of the run ends are read again", async (context) => {
  const world = await reminded(context);
  await world.ends(reply("I stopped"), complete);
  const { find } = world.conversations;
  let reads = 0;
  world.conversations.find = async (...asked) => {
    reads += 1;
    if (reads > 1) return find(...asked);
    world.write("update delivery set ended_ms = ended_ms + 1 where state = 'finished'");
    return null;
  };
  await world.advance(quiet);
  assert.deepEqual([reads, world.state(), textOf(inInbox(world))], [2, "needs user", ["I stopped".length, false]]);
});
