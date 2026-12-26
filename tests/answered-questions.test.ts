import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { endedRunsOf } from "../server/adapters/sqlite/runs.ts";
import { createBoardPage } from "../server/core/team/board-page.ts";
import { createCrashes } from "../server/core/team/crashes.ts";
import { failuresToTell } from "../server/core/team/run-counts.ts";
import { asked, reply, started, type World } from "./card-world.ts";
import { complete, interrupted } from "./delivering-world.ts";

const maple = 1;
const biscuit = 2;
const quiet = 26_000;

async function receives(world: World) {
  await world.look(maple);
  world.receives(maple);
  await world.look(maple);
}

async function says(world: World, text = "The second one") {
  world.clock.now += 1000;
  assert.equal(world.fromUser(text, maple).kind, "saved");
}

async function askedAndTold(context: TestContext) {
  const world = await asked(context);
  await says(world);
  await receives(world);
  return world;
}

const written = (world: World) => world.questions().map(({ written: one }) => one && [one.text, one.state]);
const parts = (world: World) => world.rows("select run_part from message where run = 1 order by id").flat();

test("an answer in the conversation goes on with the same work, without a line in the Inbox and without another message", async (context) => {
  const world = await askedAndTold(context);
  assert.equal(world.answered(), "closed");
  assert.deepEqual([world.state(), world.questions(), parts(world)], ["open", [], ["card"]]);
  world.gives("done");
  await world.ends(reply("Ready"), complete);
  assert.deepEqual([world.run(), world.place(), parts(world)], [[["done", "It works", "bot"]], "done", ["card"]]);
  assert.deepEqual(world.errors, []);
});

test("the question says that the message waits, that the bot reads it, and that the bot didn't take it as the answer", async (context) => {
  const world = await asked(context);
  assert.deepEqual(written(world), [undefined]);
  await says(world, "Look at the logs too");
  assert.deepEqual(written(world), [["Look at the logs too", "waits"]]);
  await receives(world);
  assert.deepEqual(written(world), [["Look at the logs too", "inTurn"]]);
  await world.ends(reply("They are fine"), complete);
  assert.deepEqual([world.state(), written(world)], ["needs user", [["Look at the logs too", "notTheAnswer"]]]);
  const [question] = world.questions();
  assert.equal(question?.written?.atMilliseconds, world.rows("select created_ms from message where text = 'Look at the logs too'").flat()[0]);
  await says(world, "The second one");
  assert.deepEqual(written(world), [["The second one", "waits"]]);
  await receives(world);
  assert.equal(world.answered(), "closed");
});

test("a turn that is cut leaves the question, and one that was answered in it ends the run as any other", async (context) => {
  const world = await askedAndTold(context);
  await world.ends(interrupted);
  assert.deepEqual([world.state(), written(world)], ["needs user", [["The second one", "cut"]]]);

  const other = await askedAndTold(context);
  assert.equal(other.answered(), "closed");
  await other.ends(interrupted);
  const ended = () => other.team().inbox.troubles(other.clock.now).ended.length;
  assert.deepEqual([other.state(), ended()], ["interrupted", 1]);
  other.startCard(1);
  assert.equal(ended(), 0, "a new start of the card closes the line");
});

test("a Stop in the turn of the answer, or in one that came after it, is of the card", async (context) => {
  const world = await askedAndTold(context);
  world.answered();
  const stops = () => world.rows("select run from turn_stop order by id").flat();
  const save = () => world.team().turnStops.save({ bot: maple, session: Number(world.rows("select max(id) from session where bot = 1").flat()[0]), askedAtMilliseconds: world.clock.now });
  save();
  await world.ends(complete);
  save();
  assert.deepEqual(stops(), [1, 1]);
});

test("after a crash in the turn of the answer the card goes on, and the user has no line about the message", async (context) => {
  const world = await askedAndTold(context);
  world.answered();
  world.terminals.finish(world.terminalOf(maple), { reason: "serverDied", exitCode: null });
  world.team().sessions.end(Number(world.rows("select max(id) from session where bot = 1").flat()[0]), world.clock.now, null, true);
  world.clock.now += 1000;
  world.openBot(maple);
  await world.look(maple);
  const crashes = createCrashes({ store: world.team().crashes, runs: world.runs(), boardRevision: () => world.team().boardPage.revision(), onChange: () => undefined, now: () => world.clock.now });
  const [crash] = crashes.open();
  const database = new DatabaseSync(world.path, { readOnly: true });
  const [cut] = endedRunsOf(database, 1);
  database.close();
  assert.equal(failuresToTell(Array.from({ length: 3 }, () => ({ ...(cut ?? assert.fail("no run")), isStartedByUser: false }))), null, "a crash isn't a failure of the bot");
  assert.deepEqual([world.state(), crash?.turns.map(({ run, stays }) => [run?.id, stays])], ["interrupted", [[1, null]]]);
  assert.equal(crashes.goOn(crash?.id ?? 0, crash?.turns.map(({ delivery }) => delivery) ?? []).length, 1);
  assert.deepEqual(world.rows("select state from card_run order by id"), [["interrupted"], ["open"]]);
  assert.match(String(world.rows("select text from message where run = 2").flat()[0]), /^Your last turn on this card was cut/);
  assert.deepEqual(world.team().inbox.troubles(world.clock.now).ended, []);
});

test("the card and the board have what the user wrote, and the board is read again when it changes", async (context) => {
  const world = await asked(context);
  const { board, works, boardPage } = world.team();
  const waits = { open: () => assert.fail("no card is opened") };
  const page = createBoardPage({ store: board, team: "/t/bin/guild", works, waits, viewOf: () => ({ kind: "notKnown" }), onMessage: () => undefined, identityOf: () => null, command: { path: "", limitMilliseconds: 1 }, pageStore: boardPage, projects: () => [{ id: 1, cardPrefix: "ONE" }], botsOf: () => [], now: () => world.clock.now });
  const seen = () => [page.revision(), page.list(1, 5)?.lines[0]?.work];
  const [before, first] = seen();
  assert.deepEqual(first, { kind: "needsUser" });
  await says(world);
  const [after, second] = seen();
  assert.deepEqual(second, { kind: "needsUser", written: "waits" });
  await receives(world);
  assert.equal(new Set([before, after, page.revision()]).size, 3);
});

test("without a message of the user after the question nothing is closed: not one before it, one that waits, nor one of a bot", async (context) => {
  const world = await started(context);
  await says(world, "written before");
  world.clock.now += 1000;
  world.gives("needs user", "Which one?");
  await world.ends(reply("I asked"), complete);
  await receives(world);
  assert.deepEqual([world.answered(), written(world)], ["notWritten", [undefined]]);
  await world.ends(complete);
  world.clock.now += 1000;
  assert.equal(world.fromBot(biscuit, maple, "The second one").kind, "saved");
  await receives(world);
  assert.deepEqual([world.answered(), written(world)], ["notWritten", [undefined]]);
  await says(world);
  assert.deepEqual([world.answered(), written(world)], ["notWritten", [["The second one", "waits"]]]);
  assert.equal(world.state(), "needs user");
});

test("a message sent again counts by the hour of the first one", async (context) => {
  const world = await started(context);
  await says(world, "written before");
  world.clock.now += 1000;
  world.gives("needs user", "Which one?");
  await world.ends(reply("I asked"), complete);
  await receives(world);
  await world.ends(interrupted);
  const cut = Number(world.rows("select max(id) from delivery").flat()[0]);
  world.clock.now += 1000;
  assert.equal(world.team().inbox.repeat(cut, world.clock.now).kind, "sent");
  await receives(world);
  assert.deepEqual([world.answered(), written(world)], ["notWritten", [undefined]]);
});

test("in a room only a message of the user that called the bot counts", async (context) => {
  const world = await asked(context);
  const { rooms } = world.team();
  // The calls of one room go one after the other, so each message has a room.
  const roomOf = (name: string) => {
    const made = rooms.createRoom({ project: 1, name, members: [maple, biscuit] }, world.clock.now);
    return made.kind === "created" ? made.id : assert.fail(made.kind);
  };
  const post = (room: number, text: string, bots: readonly number[]) => {
    world.clock.now += 1000;
    const { kind } = rooms.saveMessage({ request: crypto.randomUUID(), room, text, expected: bots }, world.clock.now);
    assert.equal(kind, "saved");
  };
  post(roomOf("ideas"), "@biscuit the second one", [biscuit]);
  assert.deepEqual(written(world), [undefined]);
  const room = roomOf("plans");
  post(room, "@maple the second one", [maple]);
  post(room, "@biscuit and you?", [biscuit]);
  assert.deepEqual([written(world), world.questions()[0]?.written?.room], [[["@maple the second one", "waits"]], room]);
  await receives(world);
  assert.deepEqual([written(world), world.answered(), world.state()], [[["@maple the second one", "inTurn"]], "closed", "open"]);
});

test("the answer in the card and the one in the conversation start the work once", async (context) => {
  const world = await askedAndTold(context);
  const [question] = world.questions();
  assert.equal(world.answered(), "closed");
  assert.equal(world.answer("The second one", { question: question?.question ?? 0 }).kind, "questionClosed");
  assert.equal(world.answered(), "alreadyClosed", "the answer of the command can get lost");
  assert.deepEqual(parts(world), ["card"]);

  const other = await askedAndTold(context);
  assert.equal(other.answer("The first one").kind, "answered");
  assert.equal(other.answered(), "notAsking");
  assert.deepEqual(parts(other), ["card", "answer"]);
});

test("the bot that gives the result without the command ends the run as before, and then the command is refused", async (context) => {
  const world = await askedAndTold(context);
  world.gives("done");
  assert.equal(world.answered(), "resultGiven");
  await world.ends(reply("Ready"), complete);
  assert.deepEqual([world.state(), world.place()], ["done", "done"]);
  assert.equal(world.answered(), "runEnded");
});

test("of two cards that ask, only the one of the command goes on", async (context) => {
  const world = await started(context, 2);
  world.gives("needs user", "Which one?");
  await world.ends(complete);
  await receives(world);
  world.gives("needs user", "And here?", { run: 2 });
  await world.ends(complete);
  await says(world);
  await receives(world);
  assert.equal(world.answered(2), "closed");
  assert.deepEqual(world.rows("select state from card_run order by id"), [["needs user"], ["open"]]);
  assert.deepEqual([world.answered(1, 2), world.answered(9)], ["notYourRun", "notYourRun"]);
});

test("the turn that ends without a result brings one reminder, and only then the user is asked, also after a restart", async (context) => {
  const world = await started(context, 1, { reminds: true });
  world.gives("needs user", "Which one?");
  await world.ends(complete);
  await says(world);
  await receives(world);
  assert.equal(world.answered(), "closed");
  await world.advance(quiet);
  assert.deepEqual(parts(world), ["card"], "the bot works");
  await world.stop();
  await world.start();
  world.followResults();
  world.followReminders();
  assert.deepEqual([world.state(), world.questions()], ["open", []]);
  await world.advance(40_000);
  await world.ends(reply("I stopped"), complete);
  await world.advance(quiet);
  assert.deepEqual([parts(world), world.state()], [["card", "reminder"], "open"]);
  await receives(world);
  await world.ends(complete);
  await world.advance(quiet);
  assert.deepEqual([parts(world), world.state()], [["card", "reminder"], "needs user"]);
});

test("a turn of another message in which the bot says that it was the answer is the one that goes on", async (context) => {
  const world = await askedAndTold(context);
  await world.ends(complete);
  world.clock.now += 1000;
  world.fromBot(biscuit, maple, "Did the user answer you?");
  await receives(world);
  assert.equal(world.answered(), "closed");
  const last = Number(world.rows("select max(id) from delivery").flat()[0]);
  assert.deepEqual(world.rows("select answered_in from card_run"), [[last]]);
  const [work] = world.team().works.works("open");
  assert.deepEqual([work?.last?.delivery, work?.last?.part, work?.last?.state], [last, "answer", "arrived"]);
});
