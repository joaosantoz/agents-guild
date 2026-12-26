import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { mostLaterTexts, outcomeIn } from "../server/core/team/later-texts.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { graceAfterStart } from "../server/core/team/room-loop.ts";
import { userRules } from "../server/core/team/user-calls.ts";
import { complete, deliveringWorld, failed, interrupted } from "./delivering-world.ts";
import { changeModelOf } from "./models.ts";
import { writeInRoom } from "./room-messages.ts";
import { createOldTeam, rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const rules = { ...deliveryRules, user: userRules("zoe") };
type Told = Parameters<Awaited<ReturnType<typeof deliveringWorld>>["tell"]>[1];
const work = (key: string): Told => ({ kind: "work", change: { kind: "answered", calls: [], work: { key, kind: "command", name: `work ${key}`, startedAtMilliseconds: 2 }, nameOfCall: true, stopped: [] } });
const began = (...works: readonly string[]): Told => ({ kind: "began", works });
const notice = (...works: readonly string[]): Told => ({ kind: "notice", works });
const reply = (text: string): Told => ({ kind: "reply", text });
const typed: Told = { kind: "received", text: "and this?" };

async function room(context: TestContext) {
  const world = await deliveringWorld(context, ["ant", "bay", "cod"], rules);
  world.team().rooms.createRoom({ project: 1, name: "plans", members: [1, 2, 3] }, 1);
  await world.askRooms();
  world.clock.now += graceAfterStart;
  world.followLater();
  const asks = async (written: string) => {
    writeInRoom(world.team().rooms, 1, written, world.clock.now);
    world.loop().lookAtNew();
    await world.askRooms();
  };
  const answers = async (bot: number, answer: string, ...works: readonly string[]) => {
    world.receives(bot);
    await world.look(bot);
    world.works.running.set(bot, [...(world.works.running.get(bot) ?? []), ...works]);
    world.tell(bot, ...works.map(work), reply(answer), complete);
    world.status(bot, "done");
    await world.look(bot);
    await world.advance(3000);
  };
  const ends = (bot: number, ...works: readonly string[]) => void world.works.running.set(bot, (world.works.running.get(bot) ?? []).filter((key) => !works.includes(key)));
  const goesOn = async (bot: number, ...entries: readonly Told[]) => {
    ends(bot, ...entries.flatMap((entry) => (entry.kind === "began" || entry.kind === "notice" ? (entry.works ?? []) : [])));
    world.tell(bot, ...entries);
    world.status(bot, "done");
    await world.advance(9000);
  };
  const messages = () => world.rows("select text from message where room = 1 and author = 'bot' order by id").flat();
  const waits = () => world.rows("select key from left_work where done_ms is null order by key").flat();
  const calls = () => world.rows("select bot.name, mention.kind from mention join bot on bot.id = mention.bot join message on message.id = mention.message where message.author = 'bot' order by message.id").map(String);
  const questions = () => world.team().inbox.calls().map(({ paragraph, place }) => [paragraph, place.kind === "room" && place.message]);
  const restart = async () => {
    await world.stop();
    await world.start();
    world.followLater();
    await world.settle();
  };
  return { ...world, restart, asks, answers, ends, goesOn, messages, waits, calls, questions };
}

async function started(context: TestContext, ...works: readonly string[]) {
  const world = await room(context);
  await world.asks("@ant");
  await world.answers(1, "Started", ...(works.length ? works : ["a"]));
  return world;
}

test("the later text enters the room once, as a quote of the answer, with its call and its question", async (context) => {
  const world = await started(context);
  assert.deepEqual([world.messages(), world.waits()], [["Started"], ["a"]]);
  await world.goesOn(1, began("a"), reply("Passed, @bay look\n\n@zoe may I merge?"), complete);
  await world.advance(60_000);
  assert.deepEqual(world.messages(), ["Started", "Passed, @bay look\n\n@zoe may I merge?"]);
  assert.deepEqual(world.rows("select quoted, depth from message where author = 'bot' and room = 1 order by id"), [[null, 1], [2, 2]]);
  assert.deepEqual(world.team().roomsPage.lines(1, { kind: "newest" }, 50)?.filter(({ isContinuation }) => isContinuation).map(({ id, quote }) => [id, quote?.message]), [[3, 2]]);
  assert.deepEqual([world.calls(), world.questions(), world.waits()], [["bay,call"], [["@zoe may I merge?", 3]], []]);
  assert.match(world.terminals.sent.at(-1)?.text ?? "", /<guild-quote bot="ant">\nStarted\n<\/guild-quote>\nPassed, @bay look/);
  assert.deepEqual(world.errors, []);
});

test("an open question of the first answer stays beside the one of the later text, and an answer in the room closes both", async (context) => {
  const world = await room(context);
  await world.asks("@ant");
  await world.answers(1, "@zoe which branch?", "a");
  await world.goesOn(1, began("a"), reply("@zoe may I merge?"), complete);
  assert.deepEqual(world.questions(), [["@zoe which branch?", 2], ["@zoe may I merge?", 3]]);
  await world.asks("@bay yes");
  assert.deepEqual(world.questions(), []);
});

test("a direct message between the two texts never enters, and neither does its answer", async (context) => {
  const world = await started(context);
  world.resting.cached.add(1);
  world.fromUser("private", 1);
  await world.look(1);
  await world.answers(1, "Private answer");
  world.resting.cached.clear();
  await world.goesOn(1, began("a"), reply("Passed"), complete);
  assert.deepEqual(world.messages(), ["Started", "Passed"]);
});

test("two works of one answer give one text for each turn", async (context) => {
  const together = await started(context, "a", "b");
  await together.goesOn(1, began("a"), notice("b"), reply("Both"), complete);
  assert.deepEqual([together.messages(), together.waits()], [["Started", "Both"], []]);
  const apart = await started(context, "a", "b");
  await apart.goesOn(1, began("a"), reply("First"), complete);
  assert.deepEqual([apart.messages(), apart.waits()], [["Started", "First"], ["b"]]);
  await apart.goesOn(1, began("b"), reply("Second"), complete);
  assert.deepEqual([apart.messages(), apart.waits()], [["Started", "First", "Second"], []]);
});

test("a turn with the works of two answers, or with a message, enters nowhere and ends the waits", async (context) => {
  const cases: readonly (readonly Told[])[] = [[began("a"), notice("b")], [began("a"), typed, notice("b")], [typed, notice("a"), notice("b")]];
  for (const entries of cases) {
    const world = await started(context);
    await world.asks("@ant again");
    await world.answers(1, "Started again", "b");
    await world.goesOn(1, ...entries, reply("Mixed"), complete);
    assert.deepEqual([world.messages(), world.waits()], [["Started", "Started again"], []]);
  }
});

test("a later turn that fails, is stopped, is empty or passes posts nothing", async (context) => {
  for (const entries of [[reply("part"), failed(false)], [reply("part"), interrupted], [complete], [reply("PASS"), complete]]) {
    const world = await started(context);
    await world.goesOn(1, began("a"), ...entries);
    assert.deepEqual([world.messages(), world.waits(), world.rows("select 1 from user_call")], [["Started"], [], []], JSON.stringify(entries));
  }
});

test("a turn that is still open waits, and one that the bot left open for 20 seconds ends the wait", async (context) => {
  const world = await started(context);
  world.ends(1, "a");
  world.tell(1, began("a"), reply("part"));
  world.status(1, "working");
  await world.advance(120_000);
  assert.deepEqual([world.messages(), world.waits()], [["Started"], ["a"]]);
  world.status(1, "done");
  await world.advance(12_000);
  assert.deepEqual(world.waits(), ["a"]);
  await world.advance(15_000);
  assert.deepEqual([world.messages(), world.waits()], [["Started"], []]);
});

test("a text waits until the conversation is quiet for 2 seconds, and the last one of the turn enters", async (context) => {
  const world = await started(context);
  world.ends(1, "a");
  world.tell(1, began("a"), reply("First"), complete);
  world.status(1, "done");
  const reads: number[] = [];
  world.during.read = () => reads.push(world.clock.now);
  while (!reads.length) await world.advance(1000);
  await world.advance(1000);
  assert.deepEqual(world.messages(), ["Started"]);
  world.tell(1, reply("Second"), complete);
  await world.advance(5000);
  assert.deepEqual(world.messages(), ["Started", "Second"]);
});

test("a text doesn't wait for the end of the next turn", async (context) => {
  const world = await started(context);
  world.ends(1, "a");
  world.tell(1, began("a"), reply("Passed"), complete, typed);
  world.status(1, "working");
  await world.advance(6000);
  assert.deepEqual(world.messages(), ["Started", "Passed"]);
});

test("a work that ended without a turn stops waiting after 20 seconds, and never while the bot is in another turn", async (context) => {
  const world = await started(context, "a", "b");
  world.ends(1, "a");
  world.tell(1, typed);
  world.status(1, "working");
  await world.advance(120_000);
  assert.deepEqual(world.waits(), ["a", "b"]);
  world.tell(1, reply("answer"), complete);
  world.status(1, "done");
  await world.advance(15_000);
  assert.deepEqual(world.waits(), ["a", "b"]);
  await world.advance(15_000);
  assert.deepEqual([world.waits(), world.messages()], [["b"], ["Started"]], "b still runs");
});

test("with other work still running, the text enters when the bot is at rest", async (context) => {
  const world = await started(context, "a", "b");
  world.ends(1, "a");
  world.tell(1, began("a"), reply("Passed"), complete);
  world.status(1, "working");
  await world.advance(10_000);
  assert.deepEqual(world.messages(), ["Started"]);
  world.resting.cached.add(1);
  await world.advance(10_000);
  assert.deepEqual([world.messages(), world.waits()], [["Started", "Passed"], ["b"]]);
});

test("nothing is read while the works run, aren't known or hc is disconnected", async (context) => {
  const world = await started(context);
  let reads = 0;
  world.during.read = () => (reads += 1);
  await world.advance(60_000);
  world.works.running.set(1, null);
  world.tell(1, began("a"), reply("Passed"), complete);
  await world.advance(60_000);
  assert.deepEqual([reads, world.waits()], [0, ["a"]]);
  world.works.running.set(1, []);
  world.link.isConnected = false;
  await world.advance(60_000);
  assert.deepEqual([world.messages(), world.waits()], [["Started"], ["a"]]);
  world.link.isConnected = true;
  await world.advance(9000);
  assert.deepEqual(world.messages(), ["Started", "Passed"]);
});

test("a restart of the server at any point loses and repeats nothing", async (context) => {
  const entries = [began("a"), reply("Passed"), complete];
  for (const known of [0, 1, 2, 3]) {
    const world = await started(context);
    world.ends(1, ...(known ? ["a"] : []));
    world.tell(1, ...entries.slice(0, known));
    await world.restart();
    world.ends(1, "a");
    world.tell(1, ...entries.slice(known));
    world.status(1, "done");
    await world.advance(9000);
    await world.restart();
    await world.advance(30_000);
    assert.deepEqual([world.messages(), world.waits()], [["Started", "Passed"], []], `${known} entries before the stop`);
  }
});

test("the text, its call, its question and the end of the wait are saved together", async (context) => {
  const world = await started(context);
  world.write("create trigger stops before insert on user_call begin select raise(abort, 'stopped'); end");
  await world.goesOn(1, began("a"), reply("@bay look\n\n@zoe may I?"), complete);
  assert.deepEqual([world.messages(), world.waits(), world.calls()], [["Started"], ["a"], []]);
  assert.deepEqual(world.errors, ["later 1 stopped"], "one line for the same problem");
  world.write("drop trigger stops");
  await world.advance(9000);
  assert.deepEqual([world.messages().length, world.waits(), world.calls(), world.questions().length], [2, [], ["bay,call"], 1]);
});

test("a terminal that ended still gives a complete text, and an incomplete one ends the wait", async (context) => {
  for (const [entries, expected] of [[[began("a"), reply("Passed"), complete], ["Started", "Passed"]], [[began("a"), reply("part")], ["Started"]], [[], ["Started"]]] as const) {
    const world = await started(context);
    world.works.running.set(1, null);
    world.tell(1, ...entries);
    world.team().sessions.end(1, world.clock.now, null);
    await world.advance(6000);
    assert.deepEqual([world.messages(), world.waits()], [expected, []]);
  }
});

test("a later text that waits still enters after a change of model", async (context) => {
  const world = await started(context);
  world.works.running.set(1, []);
  world.tell(1, began("a"), reply("Passed"), complete);
  changeModelOf(world, 1);
  await world.advance(9000);
  assert.deepEqual([world.messages(), world.waits()], [["Started", "Passed"], []]);
});

test("after a /clear, nothing enters and the wait ends", async (context) => {
  const world = await started(context);
  world.write("update session set conversation = 'another' where bot = 1");
  await world.goesOn(1, began("a"), reply("Passed"), complete);
  assert.deepEqual([world.messages(), world.waits()], [["Started"], []]);
});

test("a bot that left the room, or a removed room, gets no text and no question", async (context) => {
  for (const leave of [(world: Awaited<ReturnType<typeof room>>) => world.team().rooms.removeMember(1, 1, 5), (world: Awaited<ReturnType<typeof room>>) => world.team().rooms.removeRoom(1, 5)]) {
    const world = await started(context);
    leave(world);
    await world.goesOn(1, began("a"), reply("@zoe may I?"), complete);
    assert.deepEqual([world.messages(), world.waits(), world.questions()], [["Started"], [], []]);
  }
});

test("a removed bot waits for nothing", async (context) => {
  const world = await started(context);
  world.team().store.removeBot(1, 5);
  assert.deepEqual(world.team().laterTexts.waiting(), []);
});

test("in a paused team the text enters, and its call waits", async (context) => {
  const world = await started(context);
  world.queue().pause();
  const sent = world.terminals.sent.length;
  await world.goesOn(1, began("a"), reply("@bay look"), complete);
  assert.deepEqual([world.messages(), world.calls(), world.terminals.sent.length], [["Started", "@bay look"], ["bay,call"], sent]);
});

test("each text is one deeper than the one that it continues, so the third in a row calls nobody", async (context) => {
  const world = await started(context);
  await world.goesOn(1, began("a"), work("b"), reply("@bay one"), complete);
  assert.deepEqual(world.waits(), ["b"]);
  await world.goesOn(1, began("b"), work("c"), reply("@bay two\n\n@zoe may I?"), complete);
  assert.deepEqual(world.rows("select quoted, depth from message where author = 'bot' and room = 1 order by id"), [[null, 1], [2, 2], [3, 3]]);
  assert.deepEqual([world.calls(), world.questions().length], [["bay,call", "bay,over the limit"], 1]);
});

test("a subagent that works again with the same identifier gives each of its texts", async (context) => {
  const world = await started(context);
  await world.goesOn(1, began("a"), work("a"), reply("Asked again"), complete);
  await world.advance(30_000);
  assert.deepEqual([world.messages(), world.waits()], [["Started", "Asked again"], []], "its second end has no turn");
  const again = await started(context);
  await again.goesOn(1, began("a"), work("a"), reply("Asked again"), complete);
  again.works.running.set(1, ["a"]);
  await again.advance(60_000);
  assert.deepEqual(again.waits(), ["a"]);
  await again.goesOn(1, began("a"), work("a"), reply("And again"), complete);
  await again.goesOn(1, began("a"), reply("Final"), complete);
  assert.deepEqual([again.messages(), again.waits(), again.errors], [["Started", "Asked again", "And again", "Final"], [], []]);
  assert.deepEqual(again.rows("select count(distinct done_ms) from left_work"), [[3]], "each wait keeps its own end");
});

test("a subagent that ended and began again inside the first answer still gives its text", async (context) => {
  const world = await room(context);
  await world.asks("@ant");
  world.receives(1);
  world.works.running.set(1, ["a"]);
  world.tell(1, work("a"), notice("a"), work("a"), reply("Started"), complete);
  world.status(1, "done");
  await world.look(1);
  await world.advance(3000);
  assert.deepEqual(world.waits(), ["a"]);
  await world.goesOn(1, began("a"), reply("Final"), complete);
  assert.deepEqual([world.messages(), world.waits()], [["Started", "Final"], []]);
});

test("a turn with works of two texts continues the deepest one", async (context) => {
  const world = await started(context, "a", "b");
  await world.goesOn(1, began("a"), work("c"), reply("First"), complete);
  await world.goesOn(1, began("b"), notice("c"), reply("Both"), complete);
  assert.deepEqual(world.rows("select text, quoted, depth from message where author = 'bot' and room = 1 order by id"), [["Started", null, 1], ["First", 2, 2], ["Both", 3, 3]]);
});

test("a wait ends once, and a later turn keeps the work that it told out of the ones without a turn", async (context) => {
  const world = await started(context);
  const [wait] = world.team().laterTexts.waiting();
  assert.ok(wait);
  const later = { id: "t", works: ["a"], isOfAnswer: true, isAtLimit: false, isLast: true, turn: { kind: "finished", answer: "Passed" } } as const;
  const seen = { isOver: () => true, isAtEnd: true, running: ["c"], canGoOn: () => false };
  assert.deepEqual(outcomeIn({ ...wait, open: ["a", "b", "c"] }, [later], seen).settled, [{ delivery: 1, ended: ["a"], later: { turn: "t", text: "Passed", works: [] } }, { delivery: 1, ended: ["b"], later: null }]);
  for (const turn of ["one", "two"]) world.team().laterTexts.settle({ delivery: 1, ended: ["a"], later: { turn, text: turn, works: [] } }, 5);
  assert.deepEqual(world.messages(), ["Started", "one"]);
});

test("the work that a silent later turn leaves is still followed, at the same depth", async (context) => {
  const world = await started(context);
  for (const [key, next] of [["a", "b"], ["b", "c"], ["c", "d"]] as const) await world.goesOn(1, began(key), work(next), reply("PASS"), complete);
  await world.goesOn(1, began("d"), reply("Passed, @bay"), complete);
  assert.deepEqual(world.messages(), ["Started", "Passed, @bay"]);
  assert.deepEqual([world.calls(), world.rows("select quoted from message where text = 'Passed, @bay'")], [["bay,call"], [[2]]]);
});

test("an answer has at most 10 later texts, the last one says so, and only a question goes out after them", async (context) => {
  const world = await started(context, "w0");
  await world.asks("@bay");
  await world.answers(2, "Of bay", "x");
  await world.goesOn(2, began("x"), reply("Later of bay"), complete);
  for (let index = 0; index < mostLaterTexts - 1; index += 1) await world.goesOn(1, began(`w${index}`), work(`w${index + 1}`), reply(`Text ${index + 1}`), complete);
  await world.goesOn(1, began("w9"), work("w9"), reply("PASS"), complete);
  assert.deepEqual(world.rows("select 1 from message where author = 'app'"), [], "a silent turn isn't the last text");
  for (let index = mostLaterTexts - 1; index < mostLaterTexts + 2; index += 1) await world.goesOn(1, began(`w${index}`), work(`w${index + 1}`), reply(`Text ${index + 1}${index >= mostLaterTexts ? "\n\n@zoe may I?" : ""}`), complete);
  assert.deepEqual([world.messages().length, world.messages().at(-1)], [3 + mostLaterTexts, "Text 10"]);
  const lines = world.team().roomsPage.lines(1, { kind: "newest" }, 50) ?? [];
  assert.deepEqual([lines.filter(({ isContinuation }) => isContinuation).length, lines.filter(({ isLastContinuation }) => isLastContinuation).map(({ text }) => text)], [1 + mostLaterTexts, ["Text 10"]]);
  const said = world.rows("select text from message where room = 1 and author = 'app'").flat();
  assert.equal(said.length, 1);
  assert.match(String(said[0]), /^This was the last of the 10 later texts that ant can add/);
  const last = world.rows("select id from message where text = 'Text 10'").flat()[0];
  assert.deepEqual(world.questions(), [["@zoe may I?", last], ["@zoe may I?", last]]);
});

test("a text that the room can't accept is explained in the room", async (context) => {
  const world = await room(context);
  await world.asks("@bay");
  await world.answers(2, "@ant go");
  await world.askRooms();
  await world.answers(1, "Started", "a");
  await world.goesOn(1, began("a"), reply("x".repeat(100_001)), complete);
  assert.deepEqual([world.messages(), world.waits()], [["@ant go", "Started"], []]);
  assert.match(String(world.rows("select text from message where room = 1 and author = 'app'").flat()[0]), /didn't accept the answer/);
  assert.match(String(world.rows("select message.text from delivery join message on message.id = delivery.message where delivery.bot = 2 and message.author = 'app'").flat()[0]), /didn't accept the answer/, "the bot that called knows too");
});

test("a conversation that can't be read is tried again, and doesn't stop the text of another bot", async (context) => {
  const world = await started(context);
  await world.asks("@bay");
  await world.answers(2, "Started too", "b");
  const { read } = world.conversations;
  let isBroken = true;
  const never = new Promise<never>(() => undefined);
  world.conversations.read = (place, ...rest) => (isBroken && place.endsWith("/ant") ? never : read(place, ...rest));
  world.ends(1, "a");
  world.tell(1, began("a"), reply("Passed"), complete);
  await world.goesOn(2, began("b"), reply("Passed too"), complete);
  await world.advance(30_000);
  assert.deepEqual(world.messages(), ["Started", "Started too", "Passed too"]);
  isBroken = false;
  await world.restart();
  await world.advance(9000);
  assert.deepEqual(world.messages(), ["Started", "Started too", "Passed too", "Passed"]);
});

async function direct(context: TestContext, answer = "Started", ...works: readonly string[]) {
  const world = await room(context);
  world.fromUser("run the tests", 1);
  await world.look(1);
  await world.answers(1, answer, ...(works.length ? works : ["a"]));
  const saved = () => world.rows("select text, room from message where author = 'bot' order by id");
  const chatQuestions = () => world.team().inbox.calls().map(({ paragraph, place }) => [paragraph, place.kind]);
  return { ...world, saved, chatQuestions };
}

test("the later text of a direct message is saved once, with its question, and typed in no terminal", async (context) => {
  const world = await direct(context, "Started. @zoe which branch?");
  const sent = world.terminals.sent.length;
  await world.goesOn(1, began("a"), reply("Passed, @bay look\n\n@zoe may I merge?"), complete);
  await world.restart();
  await world.advance(30_000);
  assert.deepEqual(world.saved(), [["Started. @zoe which branch?", null], ["Passed, @bay look\n\n@zoe may I merge?", null]]);
  assert.deepEqual(world.chatQuestions(), [["Started. @zoe which branch?", "chat"], ["@zoe may I merge?", "chat"]]);
  assert.deepEqual([world.waits(), world.calls(), world.terminals.sent.length, world.errors], [[], [], sent, []]);
  world.fromUser("yes", 1);
  assert.deepEqual(world.chatQuestions(), []);
});

test("the later text of a direct message has a number that the user can quote, only with its bot", async (context) => {
  const world = await room(context);
  world.fromUser("run the tests", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  world.works.running.set(1, ["a", "b"]);
  world.tell(1, work("a"), work("b"), reply("Done"), { kind: "step", title: "Bash" }, reply("Started"), complete);
  world.status(1, "done");
  await world.look(1);
  await world.advance(3000);
  await world.goesOn(1, began("a"), reply("Done"), complete);
  await world.goesOn(1, began("b"), reply("Done"), complete);
  const times = world.talk(1).flatMap((entry) => (entry.kind === "reply" && entry.text === "Done" ? [entry.atMilliseconds] : []));
  const queue = world.team().queue;
  const numberAt = (at = 0) => queue.answersOf(1, { from: Math.min(...times), to: Math.max(...times) }).find(({ text, sentAtMilliseconds, savedAtMilliseconds }) => text === "Done" && sentAtMilliseconds <= at && at <= savedAtMilliseconds)?.message;
  assert.deepEqual(times.map(numberAt), [undefined, 3, 4], "the first one is inside the first answer");
  assert.deepEqual(queue.answersOf(2, { from: 0, to: world.clock.now }), []);
  const quoting = (to: number, quoted: number) => queue.saveUserMessage({ project: 1, to: [to], text: "why?", quoted }, world.clock.now).kind;
  assert.deepEqual([quoting(1, 4), quoting(2, 4)], ["saved", "quoteNotFound"]);
});

test("the later text of a message from a bot is only saved", async (context) => {
  const world = await room(context);
  world.fromBot(2, 1);
  await world.look(1);
  await world.answers(1, "Started", "a");
  const sent = world.terminals.sent.length;
  await world.goesOn(1, began("a"), reply("Passed"), complete);
  assert.deepEqual([world.rows("select text from message where author_bot = 1").flat(), world.terminals.sent.length, world.states()], [["Started", "Passed"], sent, ["finished"]]);
});

test("a direct later turn without text saves nothing, and its work is still followed", async (context) => {
  const world = await direct(context);
  await world.goesOn(1, began("a"), work("b"), complete);
  assert.deepEqual([world.saved().length, world.waits()], [1, ["b"]]);
  await world.goesOn(1, began("b"), reply("part"), failed(false));
  assert.deepEqual([world.saved().length, world.waits()], [1, []]);
});

test("a direct answer has no limit of later texts, and the app says nothing in a room", async (context) => {
  const world = await direct(context, "Started", "w0");
  for (let index = 0; index < mostLaterTexts + 1; index += 1) await world.goesOn(1, began(`w${index}`), work(`w${index + 1}`), reply(`Text ${index + 1}`), complete);
  assert.deepEqual([world.saved().length, world.rows("select 1 from message where author = 'app'")], [2 + mostLaterTexts, []]);
  assert.deepEqual(world.rows("select count(distinct continues) from later_answer"), [[mostLaterTexts + 1]], "each text continues the one before it");
});

test("the answer of a run of a card waits for no later text", async (context) => {
  const world = await room(context);
  world.fromUser("do the card", 1);
  world.write("pragma foreign_keys = off; update message set run = 1");
  await world.look(1);
  await world.answers(1, "Started", "a");
  assert.deepEqual([world.waits(), world.rows("select text from message where author = 'bot'").flat()], [[], ["Started"]]);
});

test("a restored copy waits for no text", async (context) => {
  const world = await started(context);
  await world.team().store.copyDaily("2026-01-01");
  const copies = join(world.path, "..", "copies");
  const folder = join(world.path, "..", "..", "restored");
  mkdirSync(folder, { mode: 0o700 });
  copyFileSync(join(copies, readdirSync(copies)[0] ?? assert.fail()), join(folder, "team.db"));
  const restored = await openTeam({ rules, folder, now: () => 9 });
  context.after(restored.close);
  assert.deepEqual([restored.laterTexts.waiting(), world.team().laterTexts.waiting().length], [[], 1]);
});

test("the migration keeps every question with its state, and waits for no old work", async (context) => {
  const folder = join(temporaryFolder(context), "team");
  const known = readMigrations();
  const path = createOldTeam(folder, known.filter(({ number }) => number < 25));
  writeIn(path, `
    insert into project (name, card_prefix) values ('one', 'ONE');
    insert into bot (project, name, agent, folder, created_ms) values (1, 'ant', 'claude', '/a', 1);
    insert into session (bot, opened_ms) values (1, 1);
    insert into room (project, name, created_ms) values (1, 'plans', 1);
    insert into message (project, author, text, created_ms, room) values (1, 'user', 'a', 1, 1), (1, 'user', 'b', 1, 1);
    insert into message (project, author, author_bot, text, created_ms, room) values (1, 'bot', 1, '@zoe one?', 1, 1), (1, 'bot', 1, '@zoe two?', 1, 1);
    ${[1, 2].map((id) => `insert into delivery (message, project, bot, room) values (${id}, 1, 1, 1);
    insert into mark (text, delivery, kind, sending_ms) values ('m${id}', ${id}, 'message', 1);
    update delivery set session = 1, mark = 'm${id}', sending_ms = 1, state = 'finished', ended_ms = 7, answer = ${id + 2} where id = ${id};`).join("\n")}
    insert into left_work (message, position, key, kind, started_ms) values (3, 0, 'old', 'command', 1);
    insert into user_call (id, project, bot, delivery, paragraph, created_ms, done_ms) values (4, 1, 1, 1, '@zoe one?', 7, 8), (9, 1, 1, 2, '@zoe two?', 7, null);`);
  const before = rowsIn(path, "select id, project, bot, delivery, card_change, paragraph, created_ms, done_ms from user_call order by id");
  const team = await openTeam({ rules, folder, now: () => 9, migrations: known });
  context.after(team.close);
  assert.deepEqual(rowsIn(path, "select id, project, bot, delivery, card_change, paragraph, created_ms, done_ms from user_call order by id"), before);
  assert.deepEqual(team.inbox.calls().map(({ id, place }) => [id, place]), [[9, { kind: "room", room: 1, delivery: 2, message: 4 }]]);
  assert.deepEqual([team.laterTexts.waiting(), rowsIn(path, "select key from left_work").flat()], [[], ["old"]]);
  assert.throws(() => writeIn(path, "insert into user_call (project, bot, delivery, paragraph, created_ms) values (1, 1, 1, 'twice', 1)"), /UNIQUE/);
});
