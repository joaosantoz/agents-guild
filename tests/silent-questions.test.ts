import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createBoard } from "../server/core/team/board.ts";
import { graceForReminders, longestWorkWait } from "../server/core/team/reminders.ts";
import { worksAgain } from "../server/core/team/silent-questions.ts";
import { asked, began, reply, started, type World } from "./card-world.ts";
import { complete } from "./delivering-world.ts";

const quiet = 26_000;
const minute = 60_000;

async function receives(world: World): Promise<void> {
  await world.look(1);
  world.receives(1);
  await world.look(1);
}

async function endedTwice(context: TestContext, cards = 1): Promise<World> {
  const world = await started(context, cards, { reminds: true });
  await world.ends(reply("Of the card"), complete);
  await world.advance(quiet);
  await receives(world);
  await world.ends(reply("I wait for the build"), complete);
  await world.advance(quiet);
  assert.equal(world.state(), "needs user");
  return world;
}

const words = (world: World) => {
  const [question] = world.questions();
  return question?.lastWords?.kind === "written" ? question.lastWords.text : question;
};
const messages = (world: World) => world.rows("select run_part from message where run = 1 order by id").flat();

test("a bot that works again takes the question back, which comes once with the new words if it ends without a result", async (context) => {
  const world = await endedTwice(context);
  const [first] = world.questions();
  world.goesOn(began);
  await world.advance(12_000);
  assert.deepEqual([world.state(), world.questions()], ["open", []]);
  assert.equal(world.answer("Go on", { question: first?.question ?? assert.fail() }).kind, "questionClosed");
  await world.ends(reply("The build failed"), complete);
  assert.equal(world.state(), "open", "it may begin another turn");
  await world.advance(quiet);
  const [second, ...others] = world.questions();
  assert.deepEqual([words(world), others, messages(world)], ["The build failed", [], ["card", "reminder"]]);
  await world.advance(5 * minute);
  assert.deepEqual([world.questions(), world.errors], [[second], []]);
});

test("a bot that works again and gives the result ends the run", async (context) => {
  const world = await endedTwice(context);
  world.goesOn(began);
  await world.advance(12_000);
  world.gives("done");
  await world.ends(complete);
  assert.deepEqual([world.state(), world.questions()], ["done", []]);
});

test("a turn that ends in a second leaves the question where it is", async (context) => {
  const world = await endedTwice(context);
  const before = world.questions();
  for (let turn = 0; turn < 4; turn += 1) {
    world.goesOn(began);
    await world.advance(1000);
    world.tell(1, complete);
    world.status(1, "done");
    await world.advance(6000);
  }
  assert.deepEqual(world.questions(), before);
});

test("a work of the run that is seen later, or that began after the question, takes it back until that work ends", async (context) => {
  for (const later of [0, minute]) {
    const world = await endedTwice(context);
    world.works.startedAtMilliseconds = world.clock.now + (later || -minute / 2);
    await world.advance(later);
    world.works.running.set(1, ["build"]);
    await world.advance(6000);
    assert.equal(world.state(), "open");
    world.works.running.delete(1);
    await world.advance(quiet);
    assert.equal(world.state(), "needs user");
  }
});

test("a work that never ends brings the question after an hour, and doesn't take it back again", async (context) => {
  const world = await endedTwice(context);
  world.works.startedAtMilliseconds = world.clock.now;
  world.works.running.set(1, ["server"]);
  await world.advance(minute);
  assert.equal(world.state(), "open");
  world.clock.now += longestWorkWait - 3 * minute;
  await world.advance(minute);
  assert.equal(world.state(), "open");
  await world.advance(2 * minute);
  const before = world.questions();
  assert.equal(before.length, 1);
  await world.advance(2 * minute);
  world.clock.now += longestWorkWait;
  await world.advance(2 * minute);
  assert.deepEqual(world.questions(), before);
});

test("the turn of another card leaves the question, and the one of an ordinary message takes it back", async (context) => {
  const world = await endedTwice(context);
  const before = world.questions();
  createBoard(world.team().board, () => world.clock.now).create({ kind: "user" }, { project: 1, title: "Other", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1, ideaOf: null });
  world.startCard(2);
  await receives(world);
  await world.advance(minute);
  assert.deepEqual(world.questions(), before);
  world.gives("done", "It works", { run: 2 });
  await world.ends(complete);
  world.fromUser("How is it going?", 1);
  await receives(world);
  await world.advance(12_000);
  assert.deepEqual([world.rows("select state from card_run order by id").flat(), world.questions()], [["open", "done"], []]);
});

test("a question that the bot asked stays while it works", async (context) => {
  const world = await asked(context);
  const before = world.questions();
  world.followReminders();
  await world.advance(graceForReminders);
  world.goesOn(began);
  await world.advance(2 * minute);
  assert.deepEqual([world.state(), world.questions()], ["needs user", before]);
});

test("a server that stops after the question left keeps the run open, and asks again", async (context) => {
  const world = await endedTwice(context);
  world.goesOn(began);
  await world.advance(12_000);
  await world.stop();
  world.clock.now += minute;
  await world.start();
  world.followReminders();
  await world.advance(graceForReminders);
  assert.equal(world.state(), "open");
  await world.ends(reply("After the start"), complete);
  await world.advance(quiet);
  assert.equal(words(world), "After the start");
});

test("only a turn that began after the question counts, and only of this card", () => {
  const question = { startedAtMilliseconds: 0, endedAtMilliseconds: 50, askedAtMilliseconds: 100, isOnOtherCard: false };
  const seen = { still: { status: "working", statusChangedAtMilliseconds: 100 }, view: { kind: "notKnown" }, now: 5100 } as const;
  const since = (statusChangedAtMilliseconds: number, now = 90_000) => worksAgain(question, { ...seen, still: { status: "working", statusChangedAtMilliseconds }, now });
  assert.deepEqual([worksAgain(question, seen), worksAgain(question, { ...seen, now: 5099 }), since(99), since(100)], [true, false, false, true]);
  assert.deepEqual([worksAgain({ ...question, isOnOtherCard: true }, seen), worksAgain(question, { ...seen, still: { status: "blocked", statusChangedAtMilliseconds: 100 } })], [false, false]);
});
