import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import { complete, deliveringWorld, emptyBox, limited } from "./delivering-world.ts";

const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;
// Longer than the 3 minutes and than the time until the next check.
const wellAfter = 10 * minute;
const question = ["❯ please work", "  ⎿  You've hit your weekly limit · resets Dec 28 at 4:34am (America/Sao_Paulo)", "", "─────────", "  What do you want to do?", "", "  ❯ 1. Stop and wait for limit to reset", "    2. Wait here, then continue automatically at Dec 28 at 4:34am", "", "  enter to confirm · esc to cancel", ""].join("\n");
type World = Awaited<ReturnType<typeof deliveringWorld>>;

const sentTo = (world: World, bot: number) => world.terminals.sent.filter(({ to }) => to === world.terminalOf(bot)).length;
const advanceTo = (world: World, time: number) => world.advance(time - world.clock.now);
const isOn = (world: World, bot = 1) => world.rows(`select is_on from bot where id = ${bot}`).flat()[0] === 1;
const isSeen = (world: World, state: NonNullable<Terminal["status"]>["state"], bot = 1) => {
  world.status(bot, state);
  return world.look(bot);
};

function ask(world: World, bot = 1, screen = question): void {
  world.status(bot, "blocked");
  world.terminals.screens.set(world.terminalOf(bot), screen);
}

async function asking(context: TestContext, bots: readonly number[] = [1], until: number | null = hour) {
  const world = await deliveringWorld(context);
  const end = until === null ? null : world.clock.now + until;
  for (const bot of bots) {
    world.fromUser(`to ${bot}`, bot);
    await world.look(bot);
  }
  for (const bot of bots) {
    world.receives(bot);
    await world.look(bot);
    world.tell(bot, limited(end));
    ask(world, bot);
    await world.look(bot);
    await world.advance(4 * second);
  }
  world.limitQuestions().start();
  await world.settle();
  return { world, until: end ?? 0, first: world.terminalOf(1) };
}

const closesAt = (until: number) => until + 3 * minute + 10 * second;

test("after the hour, the question is closed and the bot goes on once in the same conversation", async (context) => {
  const { world, until, first } = await asking(context);
  await advanceTo(world, until + 3 * minute - second);
  assert.deepEqual([world.terminals.closed, world.limitQuestions().willClose(1)], [[], true]);
  await advanceTo(world, closesAt(until));
  assert.deepEqual([world.terminals.closed, isOn(world)], [[first], true]);
  assert.deepEqual(world.terminals.opened.map(({ command }) => command), [["claude", "--resume", `talk of ${world.placeOf(1)}`]]);
  assert.notEqual(world.terminalOf(1), first);
  await world.advance(5 * second);
  assert.equal(sentTo(world, 1), 0);
  await isSeen(world, "idle");
  await world.advance(30 * second);
  assert.match(world.terminals.sent.at(-1)?.text ?? "", /The last turn ended/);
  world.receives(1);
  await world.look(1);
  world.tell(1, { kind: "reply", text: "Done" }, complete);
  await isSeen(world, "done");
  await world.advance(hour);
  assert.deepEqual([world.states(), sentTo(world, 1), world.terminals.closed.length, world.errors], [["finished"], 1, 1, []]);
});

const doubts: readonly (readonly [string, (world: World) => void])[] = [
  ["a permission", (world) => ask(world, 1, "Do you want to proceed?\n❯ 1. Yes\n  2. No\nenter to confirm · esc to cancel")],
  ["an empty screen", (world) => ask(world, 1, "")],
  ["another answer marked", (world) => ask(world, 1, question.replace("❯ 1.", "  1.").replace("  2.", "❯ 2."))],
  ["text after the question", (world) => ask(world, 1, `${question}\nanother dialog`)],
  ["a permission that hc names", (world) => world.terminals.change(world.terminalOf(1), { status: { state: "blocked", program: "claude", blockedKind: "permission", message: null } })],
  ["a terminal without the marks of the app", (world) => world.terminals.change(world.terminalOf(1), { labels: {} })],
  ["typed text", (world) => void world.typed.add(world.terminalOf(1))],
  ["a key typed before the server started again", (world) => world.write(`update session set used_ms = ${world.clock.now}`)],
  ["work in the background", (world) => void world.works.running.set(1, ["a"])],
  ["unknown work in the background", (world) => void world.works.running.set(1, null)],
  ["a message of the user in the conversation", (world) => world.tell(1, { kind: "received", text: "something else" })],
  ["a turn that went on", (world) => world.tell(1, { kind: "step", title: "Read a file" })],
];

for (const [name, happen] of doubts) {
  test(`the question stays, and only the user can answer it: ${name}`, async (context) => {
    const { world, until } = await asking(context);
    await advanceTo(world, until);
    happen(world);
    await advanceTo(world, until + wellAfter);
    assert.deepEqual([world.terminals.closed, world.limitQuestions().willClose(1)], [[], false]);
  });
}

test("a key in the question holds the close, also when the server starts again", async (context) => {
  const { world, until, first } = await asking(context);
  const press = () => {
    world.uses.set(first, 1);
    world.queue().typed(world.terminals.records.find(({ isLive }) => isLive)?.session ?? assert.fail());
  };
  press();
  await world.stop();
  world.uses.clear();
  await world.start();
  world.limitQuestions().start();
  await advanceTo(world, until + wellAfter);
  assert.deepEqual([world.terminals.closed, world.limitQuestions().willClose(1)], [[], false]);
});

test("a key that the database refused still holds the close", async (context) => {
  const { world, until, first } = await asking(context);
  const refused = context.mock.method(world.team().sessions, "saveKeys", () => assert.fail("the disk is full"));
  world.uses.set(first, 1);
  world.queue().typed(world.terminals.records.find(({ isLive }) => isLive)?.session ?? assert.fail());
  world.uses.clear();
  await advanceTo(world, until + wellAfter);
  assert.deepEqual([refused.mock.callCount(), world.terminals.closed, world.limitQuestions().willClose(1)], [1, [], false]);
  assert.deepEqual(world.rows("select used_ms from session where bot = 1"), [[null]]);
});

test("a key during the last reading holds the close", async (context) => {
  const { world, until, first } = await asking(context);
  await advanceTo(world, until + 2 * minute);
  world.during.read = () => world.uses.set(first, (world.uses.get(first) ?? 0) + 1);
  await advanceTo(world, until + wellAfter);
  assert.deepEqual(world.terminals.closed, []);
});

test("a server that stops during the last reading saves and closes nothing", async (context) => {
  const { world, until } = await asking(context);
  await advanceTo(world, until + 3 * minute - second);
  let hasStopped = false;
  world.during.read = () => {
    hasStopped = true;
    world.limitQuestions().stop();
  };
  await advanceTo(world, closesAt(until));
  assert.deepEqual([hasStopped, world.terminals.closed, world.rows("select limit_closing from delivery")], [true, [], [[null]]]);
});

test("without an hour, the question is never closed", async (context) => {
  const { world } = await asking(context, [1], null);
  await world.advance(2 * hour);
  assert.deepEqual([world.terminals.closed, world.limitQuestions().willClose(1)], [[], false]);
});

test("a click of Try now before the hour doesn't close the question", async (context) => {
  const { world, until } = await asking(context);
  assert.equal(world.queue().tryNow(1), true);
  await advanceTo(world, until - minute);
  assert.deepEqual(world.terminals.closed, []);
});

test("an hour that changes during the last reading holds the close until the new one", async (context) => {
  const { world, until, first } = await asking(context);
  await advanceTo(world, until + 3 * minute - second);
  world.during.read = () => world.write(`update delivery set limit_until_ms = ${until + hour}`);
  await advanceTo(world, until + wellAfter);
  assert.deepEqual(world.terminals.closed, []);
  await advanceTo(world, closesAt(until + hour));
  assert.deepEqual(world.terminals.closed, [first]);
});

test("a question of the terminal that opened after the close is of the user, and its answer lets the turn go on", async (context) => {
  const { world, until } = await asking(context);
  await advanceTo(world, closesAt(until));
  assert.equal(world.terminals.closed.length, 1);
  ask(world);
  await world.advance(10 * minute);
  assert.deepEqual([world.limitQuestions().willClose(1), world.terminals.closed.length, isOn(world), sentTo(world, 1)], [false, 1, true, 0]);
  world.terminals.screens.set(world.terminalOf(1), emptyBox);
  await isSeen(world, "idle");
  await world.advance(30 * second);
  assert.equal(sentTo(world, 1), 1);
});

test("a question of the terminal that opened after the user turned the bot off and on is of the user", async (context) => {
  const { world } = await asking(context);
  assert.equal(world.limitQuestions().willClose(1), true);
  assert.equal(await world.sessions().turnOff(1), "turnedOff");
  assert.equal((await world.sessions().turnOn(1)).kind, "turnedOn");
  ask(world);
  await world.advance(10 * second);
  assert.equal(world.limitQuestions().willClose(1), false);
});

test("a permission right after the bot went on is of the user", async (context) => {
  const { world, until } = await asking(context);
  await advanceTo(world, closesAt(until));
  await isSeen(world, "idle");
  await world.advance(30 * second);
  world.receives(1);
  await world.look(1);
  ask(world, 1, "Do you want to proceed?");
  await world.advance(5 * second);
  assert.equal(world.limitQuestions().willClose(1), false);
});

test("a Stop on the question and another message in doubt leave it to the user", async (context) => {
  const { world, until } = await asking(context, [1, 2]);
  world.write("update session set held = 'stopped' where bot = 1");
  world.fromUser("in doubt", 2);
  world.write("insert into session (bot, opened_ms, ended_ms) values (2, 1, 2)");
  world.write("insert into mark (text, delivery, kind, sending_ms) select 'other', id, 'message', 1 from delivery where bot = 2 and state = 'waiting'");
  world.write("update delivery set state = 'unconfirmed', mark = 'other', sending_ms = 1, reason = 'no proof that it arrived', session = (select id from session where bot = 2 and ended_ms is not null) where bot = 2 and state = 'waiting'");
  await advanceTo(world, until + wellAfter);
  assert.deepEqual([world.terminals.closed, world.limitQuestions().willClose(1), world.limitQuestions().willClose(2)], [[], false, false]);
});

test("a paused team only delays the close, so the question isn't of the user", async (context) => {
  const { world, until } = await asking(context);
  world.queue().pause();
  await advanceTo(world, until + wellAfter);
  assert.equal(world.limitQuestions().willClose(1), true);
});

test("what the terminal answers by itself isn't a key", async (context) => {
  const { world, until, first } = await asking(context);
  world.queue().typed(world.terminals.records.find(({ isLive }) => isLive)?.session ?? assert.fail());
  assert.deepEqual(world.rows("select used_ms from session where bot = 1"), [[null]]);
  await advanceTo(world, closesAt(until));
  assert.deepEqual(world.terminals.closed, [first]);
});

test("a terminal that hc ends late after the close opens the bot again", async (context) => {
  const { world, until, first } = await asking(context);
  world.terminals.ignoresClose = true;
  await advanceTo(world, closesAt(until));
  await world.advance(10 * second);
  assert.equal(world.rows("select limit_closing from delivery").flat()[0], "closing");
  world.terminals.finish(first, { reason: "killed", exitCode: null });
  await world.sessions().look(1);
  assert.deepEqual([isOn(world), world.terminals.opened.length], [true, 1]);
});

test("a click of Try now on two bots doesn't close them together", async (context) => {
  const { world, until } = await asking(context, [1, 2]);
  assert.deepEqual([world.queue().tryNow(1), world.queue().tryNow(2)], [true, true]);
  await advanceTo(world, closesAt(until));
  assert.equal(world.terminals.closed.length, 1);
});

test("a conversation that can't be read after the bot is on again lets no new message pass", async (context) => {
  const { world, until } = await asking(context);
  world.fromUser("later", 1);
  world.broken.conversations = true;
  await turnedOffAndOn(world);
  await advanceTo(world, until + wellAfter);
  assert.deepEqual([world.states(), sentTo(world, 1)], [["arrived", "waiting"], 0]);
});

test("a paused team closes nothing until it goes on", async (context) => {
  const { world, until, first } = await asking(context);
  world.queue().pause();
  await advanceTo(world, until + wellAfter);
  assert.deepEqual(world.terminals.closed, []);
  world.queue().goOn();
  await world.advance(10 * second);
  assert.deepEqual(world.terminals.closed, [first]);
});

test("a change of model that began holds the close", async (context) => {
  const { world, until } = await asking(context);
  world.write("insert into model_change (bot, request, model, effort, accepts, works, asked_ms, step_ms, state) values (1, '00000000-0000-4000-8000-000000000001', 'a', 'b', 'wait', '[]', 1, 1, 'asking')");
  await advanceTo(world, until + wellAfter);
  assert.deepEqual(world.terminals.closed, []);
});

test("two bots with the question close at least 20 s apart", async (context) => {
  const { world, until } = await asking(context, [1, 2]);
  await advanceTo(world, closesAt(until));
  assert.equal(world.terminals.closed.length, 1);
  await world.advance(25 * second);
  assert.equal(world.terminals.closed.length, 2);
});

test("a bot that doesn't open again stays off, with its message waiting, and goes on when it is turned on", async (context) => {
  const { world, until } = await asking(context);
  await advanceTo(world, closesAt(until));
  world.terminals.finish(world.terminalOf(1), { reason: "exited", exitCode: 1 });
  await world.sessions().look(1);
  await world.advance(hour);
  assert.deepEqual([isOn(world), world.terminals.opened.length, world.states()], [false, 1, ["arrived"]]);
  assert.equal(world.team().sessions.bot(1)?.offReason, "not opened after a limit");
  assert.equal(world.team().inbox.troubles(world.clock.now).off[0]?.reason, "not opened after a limit");
  assert.equal((await world.sessions().turnOn(1)).kind, "turnedOn");
  await isSeen(world, "idle");
  await world.advance(30 * second);
  assert.deepEqual([sentTo(world, 1), world.team().sessions.bot(1)?.offReason], [1, null]);
});

test("a terminal that opens and never starts its agent turns the bot off", async (context) => {
  const { world, until } = await asking(context);
  await advanceTo(world, closesAt(until));
  await world.advance(80 * second);
  assert.equal(isOn(world), true);
  await world.advance(20 * second);
  assert.deepEqual([isOn(world), world.terminals.closed.length, world.states()], [false, 2, ["arrived"]]);
  assert.equal(world.team().sessions.bot(1)?.offReason, "not opened after a limit");
});

test("an agent in the folder of the bot counts as the one try", async (context) => {
  const { world, until } = await asking(context);
  const { close } = world.terminals;
  world.terminals.close = async (address) => {
    await close.call(world.terminals, address);
    world.terminals.add({ directory: world.placeOf(1), command: ["claude"], foregroundProgram: "claude" });
  };
  await advanceTo(world, closesAt(until));
  assert.deepEqual([isOn(world), world.terminals.opened.length, world.states()], [false, 0, ["arrived"]]);
});

test("a server that stopped before the close leaves the question to the user", async (context) => {
  const { world, until, first } = await asking(context);
  world.terminals.ignoresClose = true;
  await advanceTo(world, closesAt(until));
  assert.deepEqual(world.terminals.closed, [first]);
  await world.stop();
  world.terminals.ignoresClose = false;
  await world.start();
  world.limitQuestions().start();
  await world.advance(hour);
  assert.deepEqual([world.terminals.closed.length, world.limitQuestions().willClose(1), world.rows("select limit_closing from delivery")], [1, false, [["left"]]]);
  world.terminals.finish(first, { reason: "killed", exitCode: null });
  await world.sessions().look(1);
  assert.deepEqual([isOn(world), world.team().sessions.bot(1)?.offReason], [false, "terminal closed"]);
});

test("a server that stopped after the close opens the bot again", async (context) => {
  const { world, until, first } = await asking(context);
  world.terminals.ignoresClose = true;
  await advanceTo(world, until + 3 * minute + second);
  await world.advance(4 * second);
  assert.deepEqual(world.terminals.closed, [first]);
  await world.stop();
  world.terminals.finish(first, { reason: "killed", exitCode: null });
  await world.start();
  await world.sessions().look(1);
  assert.deepEqual([isOn(world), world.terminals.opened.length], [true, 1]);
});

test("a new refusal after the bot opened again brings a new question, which is closed at its own hour", async (context) => {
  const { world, until } = await asking(context);
  await advanceTo(world, closesAt(until));
  await isSeen(world, "idle");
  await world.advance(30 * second);
  world.receives(1);
  await world.look(1);
  const next = world.clock.now + hour;
  world.tell(1, limited(next));
  ask(world);
  await world.look(1);
  await advanceTo(world, next);
  assert.equal(world.terminals.closed.length, 1);
  await advanceTo(world, closesAt(next));
  assert.equal(world.terminals.closed.length, 2);
});

async function turnedOffAndOn(world: World, between: () => void = () => undefined): Promise<void> {
  assert.equal(await world.sessions().turnOff(1), "turnedOff");
  await world.look(1);
  between();
  assert.equal((await world.sessions().turnOn(1)).kind, "turnedOn");
  await isSeen(world, "idle");
}

test("a bot turned off and on during the wait keeps its turn, before its new messages", async (context) => {
  const { world, until } = await asking(context);
  world.fromUser("later", 1);
  await turnedOffAndOn(world, () => assert.deepEqual(world.states(), ["arrived", "waiting"]));
  await advanceTo(world, until + 2 * minute);
  assert.deepEqual([world.states(), sentTo(world, 1)], [["arrived", "waiting"], 0]);
  await advanceTo(world, closesAt(until));
  assert.equal(sentTo(world, 1), 1);
  assert.match(world.terminals.sent.at(-1)?.text ?? "", /The last turn ended/);
});

test("a bot that is off keeps waiting after the hour, and Give up ends it", async (context) => {
  const { world, until } = await asking(context);
  await world.sessions().turnOff(1);
  await advanceTo(world, until + wellAfter);
  await world.look(1);
  assert.deepEqual(world.states(), ["arrived"]);
  assert.equal(world.queue().giveUp(1), true);
  assert.deepEqual(world.states(), ["failed"]);
});

test("somebody who wrote in the conversation while the bot was off ends the wait", async (context) => {
  const { world, until } = await asking(context);
  await turnedOffAndOn(world, () => world.tell(1, { kind: "received", text: "by hand" }));
  await advanceTo(world, until + wellAfter);
  assert.deepEqual([world.states(), sentTo(world, 1)], [["failed"], 0]);
});

test("a bot that opened in another conversation doesn't go on with the turn that waited", async (context) => {
  const { world, until } = await asking(context);
  await turnedOffAndOn(world, () => world.write("update session set conversation = 'another'"));
  await advanceTo(world, until + wellAfter);
  assert.deepEqual([world.states(), sentTo(world, 1)], [["failed"], 0]);
});

test("a permission that opens after the agent went on by itself isn't the question about the limit", async (context) => {
  const { world } = await asking(context);
  const before = world.rows("select state, limit_refused_ms from delivery");
  world.tell(1, { kind: "step", title: "Read a file" });
  ask(world, 1, "Do you want to proceed?");
  await world.look(1);
  await world.advance(10 * minute);
  assert.deepEqual([world.rows("select state, limit_refused_ms from delivery"), sentTo(world, 1), world.terminals.closed], [before, 1, []]);
});

test("a turn that failed at a limit, went on and asks for a permission isn't read as over", async (context) => {
  const world = await deliveringWorld(context);
  world.fromUser("one", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  world.tell(1, limited(world.clock.now + hour), { kind: "step", title: "Read a file" });
  ask(world, 1, "Do you want to proceed?");
  await world.look(1);
  await world.advance(minute);
  assert.deepEqual(world.rows("select state, limit_of, next_ms from delivery"), [["arrived", null, null]]);
});

test("Claude Code's question is recognized only as it opens", () => {
  const { isLimitQuestion } = createClaude(["claude"]);
  const isQuestion = (screen: string) => isLimitQuestion?.(screen);
  assert.equal(isQuestion(question), true);
  assert.equal(isQuestion(question.replace(/ {4}2\..*\n/, "")), true);
  const alone = question.replace(/ {4}2\..*\n/, "").replace("❯ 1.", "  1.");
  const others = [alone, question.replace("Stop and wait for limit to reset", "Upgrade"), question.replace("enter to confirm · esc to cancel", ""), question.replace("What do you want to do?", "What now?"), `${question}❯ `, ""];
  assert.deepEqual(others.map(isQuestion), others.map(() => false));
});
