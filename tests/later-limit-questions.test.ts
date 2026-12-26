import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { complete, deliveringWorld, emptyBox, limited } from "./delivering-world.ts";

const second = 1000;
const minute = 60 * second;
const untilEnd = 12 * minute;
const wellAfter = 8 * minute;
const question = ["  ⎿  You've hit your weekly limit · resets Dec 28 at 4:34am (America/Sao_Paulo)", "─────────", "  What do you want to do?", "", "  ❯ 1. Stop and wait for limit to reset", "    2. Wait here, then continue automatically at Dec 28 at 4:34am", "", "  enter to confirm · esc to cancel", ""].join("\n");
type World = Awaited<ReturnType<typeof deliveringWorld>>;
type Told = Parameters<World["tell"]>[1];

const work = (key: string): Told => ({ kind: "work", change: { kind: "answered", calls: [], work: { key, kind: "command", name: "tests", startedAtMilliseconds: 2 }, nameOfCall: true, stopped: [] } });
const reply = (text: string): Told => ({ kind: "reply", text });
const closesAt = (until: number) => until + 3 * minute + 10 * second;
const advanceTo = (world: World, time: number) => world.advance(time - world.clock.now);
const isOn = (world: World, bot = 1) => world.rows(`select is_on from bot where id = ${bot}`).flat()[0] === 1;
const sentTo = (world: World, bot = 1) => world.terminals.sent.filter(({ to }) => to === world.terminalOf(bot)).length;
const limitsIn = (world: World) => world.queue().view().limits;
const laterLimitOf = (world: World, bot = 1) => world.queue().view().bots.find((queue) => queue.bot === bot)?.laterLimit ?? null;

function ask(world: World, bot = 1, screen = question): void {
  world.status(bot, "blocked");
  world.terminals.screens.set(world.terminalOf(bot), screen);
}

async function start(world: World): Promise<void> {
  world.followLater();
  world.limitQuestions().start();
  await world.settle();
}

async function restart(world: World): Promise<void> {
  await world.stop();
  await world.start();
  await start(world);
}

async function leavesWork(world: World, bot: number, ...works: readonly string[]): Promise<void> {
  world.fromUser("run the tests", bot);
  await world.look(bot);
  world.receives(bot);
  await world.look(bot);
  world.works.running.set(bot, works);
  world.tell(bot, ...works.map(work), reply("I will tell you"), complete);
  world.status(bot, "done");
  await world.look(bot);
  await world.advance(3 * second);
}

function reaches(world: World, bot: number, until: number | null, ...works: readonly string[]): void {
  world.works.running.set(bot, (world.works.running.get(bot) ?? []).filter((key) => !works.includes(key)));
  world.tell(bot, { kind: "began", works }, limited(until));
  ask(world, bot);
}

async function asking(context: TestContext, bots: readonly number[] = [1], ends: number | null = untilEnd) {
  const world = await deliveringWorld(context);
  await start(world);
  for (const bot of bots) await leavesWork(world, bot, "a");
  const until = ends === null ? null : world.clock.now + ends;
  for (const bot of bots) reaches(world, bot, until, "a");
  await world.advance(9 * second);
  return { world, until: until ?? 0, first: world.terminalOf(1) };
}

async function opens(world: World, bot = 1): Promise<void> {
  world.terminals.screens.set(world.terminalOf(bot), emptyBox);
  world.status(bot, "idle");
  await world.look(bot);
  await world.advance(30 * second);
}

test("before the hour, the limit is saved and the page says until when, and after it the bot goes on once", async (context) => {
  const { world, until, first } = await asking(context);
  assert.deepEqual(limitsIn(world).map(({ bots, untilMilliseconds, hasEnded }) => [bots, untilMilliseconds, hasEnded]), [[[1], until, false]]);
  assert.deepEqual([laterLimitOf(world)?.moment, laterLimitOf(world)?.untilMilliseconds, world.limitQuestions().willClose(1)], ["waits", until, true]);
  await advanceTo(world, until + 3 * minute - second);
  assert.deepEqual([world.terminals.closed, laterLimitOf(world)?.moment], [[], "soon"]);
  await advanceTo(world, closesAt(until));
  assert.deepEqual([world.terminals.closed, isOn(world)], [[first], true]);
  assert.deepEqual(world.terminals.opened.map(({ command }) => command), [["claude", "--resume", `talk of ${world.placeOf(1)}`]]);
  await opens(world);
  assert.equal(sentTo(world), 1);
  assert.match(world.terminals.sent.at(-1)?.text ?? "", /A usage limit stopped your last turn/);
  world.receives(1);
  await world.look(1);
  world.tell(1, reply("Passed"), complete);
  world.status(1, "done");
  await world.look(1);
  await world.advance(30 * minute);
  assert.deepEqual([sentTo(world), world.terminals.closed.length, laterLimitOf(world), limitsIn(world), world.errors], [1, 1, null, [], []]);
  assert.deepEqual(world.rows("select text from message where author = 'bot' order by id").flat(), ["I will tell you", "Passed"]);
});

const doubts: readonly (readonly [string, (world: World) => void])[] = [
  ["a permission", (world) => ask(world, 1, "Do you want to proceed?\n❯ 1. Yes\n  2. No\nenter to confirm · esc to cancel")],
  ["another answer marked", (world) => ask(world, 1, question.replace("❯ 1.", "  1.").replace("  2.", "❯ 2."))],
  ["a permission that hc names", (world) => world.terminals.change(world.terminalOf(1), { status: { state: "blocked", program: "claude", blockedKind: "permission", message: null } })],
  ["typed text", (world) => void world.typed.add(world.terminalOf(1))],
  ["a key typed before the server started again", (world) => world.write(`update session set used_ms = ${world.clock.now}`)],
  ["another work in the background", (world) => void world.works.running.set(1, ["b"])],
  ["unknown work in the background", (world) => void world.works.running.set(1, null)],
  ["a message of the user in the conversation", (world) => world.tell(1, { kind: "received", text: "something else" })],
  ["a turn that went on", (world) => world.tell(1, { kind: "step", title: "Read a file" })],
  ["a Stop that holds the terminal", (world) => world.write("update session set held = 'stopped' where bot = 1")],
  ["a Stop after the refusal", (world) => world.write(`insert into turn_stop (bot, session, asked_ms) values (1, 1, ${world.clock.now})`)],
];

for (const [name, happen] of doubts) {
  test(`the question of a later turn stays, and only the user can answer it: ${name}`, async (context) => {
    const { world, until } = await asking(context);
    await advanceTo(world, until);
    happen(world);
    await advanceTo(world, until + wellAfter);
    assert.deepEqual([world.terminals.closed, world.limitQuestions().willClose(1)], [[], false]);
  });
}

test("another question right before the close stays open", async (context) => {
  const { world, until } = await asking(context);
  await advanceTo(world, until + 3 * minute - second);
  ask(world, 1, "Do you want to proceed?");
  await advanceTo(world, until + wellAfter);
  assert.deepEqual(world.terminals.closed, []);
});

test("a key or a Stop during the last reading holds the close", async (context) => {
  const changes: readonly ((world: World, first: string) => void)[] = [
    (world, first) => void world.uses.set(first, (world.uses.get(first) ?? 0) + 1),
    (world) => world.write(`insert into turn_stop (bot, session, asked_ms) values (1, 1, ${world.clock.now})`),
  ];
  for (const change of changes) {
    const { world, until, first } = await asking(context);
    await advanceTo(world, until + 3 * minute - second);
    let count = 0;
    world.during.read = () => {
      count += 1;
      change(world, first);
    };
    await advanceTo(world, closesAt(until));
    assert.deepEqual([count > 0, world.terminals.closed], [true, []], String(change));
  }
});

test("anything in the conversation after the saved refusal holds the close, also before the later texts are read again", async (context) => {
  const after: readonly (readonly Told[])[] = [[{ kind: "received", text: "something else" }, { kind: "step", title: "Read a file" }], [{ kind: "began", works: ["a"] }, limited(1)]];
  for (const entries of after) {
    const { world, until } = await asking(context);
    await world.stop();
    await world.start();
    world.limitQuestions().start();
    await world.advance(minute);
    world.tell(1, ...entries);
    await advanceTo(world, until + wellAfter);
    assert.deepEqual([world.team().queue.atLimit().length, world.terminals.closed], [1, []], JSON.stringify(entries));
  }
});

test("a Stop holds the question before the later texts are read again", async (context) => {
  for (const sql of ["update session set held = 'stopped' where bot = 1", "insert into turn_stop (bot, session, asked_ms) values (1, 1, 9000000000000)"]) {
    const { world } = await asking(context);
    const isHeld = () => world.team().queue.atLimit().map((one) => one.isHeld);
    assert.deepEqual(isHeld(), [false]);
    world.write(sql);
    assert.deepEqual(isHeld(), [true], sql);
  }
});

test("without an hour, the question of a later turn is of the user", async (context) => {
  const { world } = await asking(context, [1], null);
  await world.advance(30 * minute);
  assert.deepEqual([world.terminals.closed, world.limitQuestions().willClose(1), laterLimitOf(world)?.untilMilliseconds], [[], false, null]);
});

test("a message of the user that waits goes after the close, and the app adds none", async (context) => {
  const { world, until, first } = await asking(context);
  world.fromUser("and the lint?", 1);
  await advanceTo(world, closesAt(until));
  assert.deepEqual(world.terminals.closed, [first]);
  await opens(world);
  assert.equal(sentTo(world), 1);
  assert.match(world.terminals.sent.at(-1)?.text ?? "", /and the lint\?/);
  assert.deepEqual(world.rows("select count(*) from message where text like 'A usage limit%'"), [[0]]);
});

test("with an open run the question is closed too, and only the reminder goes", async (context) => {
  const { world, until, first } = await asking(context);
  world.write("insert into card (id, project, number, title, position) values (1, 1, 1, 'x', 1); insert into card_run (id, card, project, bot, card_version, started_ms) values (1, 1, 1, 1, 1, 1)");
  await advanceTo(world, closesAt(until));
  await opens(world);
  assert.deepEqual([world.terminals.closed, world.rows("select count(*) from message where text like 'A usage limit%'")], [[first], [[0]]]);
});

test("a delivery at a limit comes before a later turn, so one refusal has one close", async (context) => {
  const { world, until, first } = await asking(context);
  world.fromUser("and the lint?", 1);
  world.write(`insert into mark (text, delivery, kind, sending_ms, arrived_ms) select 'other', id, 'message', 1, 1 from delivery where state = 'waiting'`);
  world.write(`update delivery set state = 'arrived', mark = 'other', sending_ms = 1, arrived_ms = 1, session = 1, next_ms = 1, limit_of = 'account', limit_until_ms = ${until}, limit_since_ms = 1, limit_refused_ms = 1, limit_next = 'hour' where state = 'waiting'`);
  assert.deepEqual(world.team().queue.atLimit().map(({ delivery, later }) => [delivery.id, later]), [[2, undefined]]);
  assert.equal(world.team().queue.askToClose(1, ({ open }) => (assert.equal(open?.id, 2), null), world.clock.now), false);
  world.write("update delivery set state = 'cancelled', ended_ms = 2, next_ms = null where id = 2");
  assert.deepEqual(world.team().queue.atLimit().map(({ delivery, later }) => [delivery.id, later]), [[1, { works: ["a"] }]]);
  await advanceTo(world, closesAt(until));
  assert.deepEqual(world.terminals.closed, [first]);
});

test("two bots close at least 20 s apart, one from a delivery and one from a later turn", async (context) => {
  const world = await deliveringWorld(context);
  await start(world);
  await leavesWork(world, 1, "a");
  world.fromUser("hello", 2);
  await world.look(2);
  world.receives(2);
  await world.look(2);
  const until = world.clock.now + untilEnd;
  reaches(world, 1, until, "a");
  world.tell(2, limited(until));
  ask(world, 2);
  await world.look(2);
  await advanceTo(world, closesAt(until));
  assert.equal(world.terminals.closed.length, 1);
  await world.advance(25 * second);
  assert.equal(world.terminals.closed.length, 2);
});

test("a paused team only delays the close", async (context) => {
  const { world, until, first } = await asking(context);
  world.queue().pause();
  await advanceTo(world, until + wellAfter);
  assert.deepEqual([world.terminals.closed, world.limitQuestions().willClose(1)], [[], true]);
  world.queue().goOn();
  await world.advance(30 * second);
  assert.deepEqual(world.terminals.closed, [first]);
});

test("a restart before the close loses neither the hour nor the close", async (context) => {
  const { world, until, first } = await asking(context);
  await restart(world);
  assert.equal(laterLimitOf(world)?.untilMilliseconds, until);
  await advanceTo(world, closesAt(until) + 5 * second);
  assert.deepEqual(world.terminals.closed, [first]);
});

test("a server that stopped between the save and the close leaves the question to the user", async (context) => {
  const { world, until, first } = await asking(context);
  world.terminals.ignoresClose = true;
  await advanceTo(world, closesAt(until));
  assert.deepEqual(world.terminals.closed, [first]);
  world.terminals.ignoresClose = false;
  await restart(world);
  await world.advance(30 * minute);
  assert.deepEqual([world.terminals.closed.length, world.limitQuestions().willClose(1), world.rows("select limit_closing from later_limit")], [1, false, [["left"]]]);
});

test("a server that stopped after the close opens the bot again, and it goes on once", async (context) => {
  const { world, until, first } = await asking(context);
  world.terminals.ignoresClose = true;
  await advanceTo(world, closesAt(until));
  await world.stop();
  world.terminals.ignoresClose = false;
  world.terminals.finish(first, { reason: "killed", exitCode: null });
  await world.start();
  await start(world);
  await world.sessions().look(1);
  assert.deepEqual([isOn(world), world.terminals.opened.length], [true, 1]);
  await opens(world);
  await world.advance(minute);
  assert.deepEqual([sentTo(world), world.terminals.closed.length], [1, 1]);
});

test("a bot that opened again after the close isn't turned off by a later end of its terminal", async (context) => {
  const { world, until } = await asking(context);
  await advanceTo(world, closesAt(until));
  world.queue().pause();
  await opens(world);
  assert.deepEqual(world.rows("select session = (select id from session where bot = 1 and ended_ms is null) from later_limit"), [[1]]);
  world.terminals.finish(world.terminalOf(1), { reason: "serverDied", exitCode: null });
  await world.sessions().look(1);
  assert.deepEqual([isOn(world), world.terminals.opened.length], [true, 2]);
});

test("a bot that received a message as soon as it opened after the close isn't turned off by a later end of its terminal", async (context) => {
  const { world, until } = await asking(context);
  await advanceTo(world, closesAt(until));
  await world.advance(25 * second);
  world.terminals.screens.set(world.terminalOf(1), emptyBox);
  world.status(1, "idle");
  await world.look(1);
  assert.equal(sentTo(world), 1);
  world.receives(1);
  await world.look(1);
  await world.advance(30 * minute);
  world.terminals.finish(world.terminalOf(1), { reason: "serverDied", exitCode: null });
  await world.sessions().look(1);
  assert.deepEqual([isOn(world), world.terminals.opened.length], [true, 2]);
});

test("a bot that doesn't start again after the close stays off, and the message of the user waits", async (context) => {
  const { world, until } = await asking(context);
  world.fromUser("and the lint?", 1);
  await advanceTo(world, closesAt(until));
  await world.advance(110 * second);
  assert.deepEqual([isOn(world), world.team().sessions.bot(1)?.offReason, world.states().at(-1)], [false, "not opened after a limit", "waiting"]);
});

test("a new refusal after the close has its own close", async (context) => {
  const { world, until } = await asking(context);
  await advanceTo(world, closesAt(until));
  world.queue().pause();
  await opens(world);
  await world.advance(minute);
  world.queue().goOn();
  await world.advance(minute);
  world.receives(1);
  await world.look(1);
  world.works.running.set(1, ["b"]);
  world.tell(1, work("b"), reply("Again"), complete);
  world.status(1, "done");
  await world.look(1);
  await world.advance(3 * second);
  const next = world.clock.now + untilEnd;
  reaches(world, 1, next, "b");
  await world.advance(9 * second);
  assert.equal(world.limitQuestions().willClose(1), true);
  await advanceTo(world, closesAt(next));
  assert.equal(world.terminals.closed.length, 2);
});

test("the screen is read only for a later turn that a limit stopped", async (context) => {
  const world = await deliveringWorld(context);
  await start(world);
  await leavesWork(world, 1, "a");
  const read = context.mock.method(world.terminals, "screen");
  world.works.running.set(1, []);
  world.tell(1, { kind: "began", works: ["a"] }, { kind: "step", title: "Read a file" });
  ask(world, 1, "Do you want to proceed?");
  await world.advance(5 * minute);
  assert.deepEqual([read.mock.callCount(), world.team().queue.atLimit()], [0, []]);
});
