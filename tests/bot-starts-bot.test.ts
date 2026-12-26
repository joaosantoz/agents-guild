import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createStartBotCommand, noteOfState } from "../server/core/team/start-bot-command.ts";
import { startBotText } from "../server/command/stop-words.ts";
import { actionOf, textOf } from "../server/command/words.ts";
import { deliveringWorld } from "./delivering-world.ts";

const [maple, biscuit, cedar] = [1, 2, 3];
const hour = 3_600_000;
const reason = "It repeats the same work";

async function starting(context: TestContext) {
  const world = await deliveringWorld(context, ["maple", "biscuit", "cedar"]);
  const { team, sessions, rows, write, clock } = world;
  assert.equal(team().board.setOperator(maple, true, 1), "changed");
  const sessionOf = (bot: number) => Number(rows(`select id from session where bot = ${bot} order by id desc limit 1`).flat()[0]);
  const stop = (bot: number, by = maple) => sessions().stopAsBot({ session: sessionOf(by), bot, reason }, () => false);
  const start = (bot: number, by = maple) => sessions().startAsBot({ session: sessionOf(by), bot });
  const starts = () => rows("select bot, author from bot_order where kind = 'start'");
  const isOn = (bot: number) => team().sessions.bot(bot)?.isOn;
  const savedStart = (bot: number, author: number, at: number) => write(`insert into bot_order (bot, author, kind, created_ms) values (${bot}, ${author}, 'start', ${at})`);
  return { ...world, stop, start, starts, isOn, savedStart, now: () => clock.now };
}

type World = Awaited<ReturnType<typeof starting>>;

test("a bot turns on again the one that it stopped, in the same conversation and once", async (context) => {
  const { stop, start, starts, rows, isOn, team, terminals, now } = await starting(context);
  await stop(biscuit);
  const live = terminals.live().length;
  const results = await Promise.all([start(biscuit), start(biscuit)]);
  assert.deepEqual(results.map(({ kind }) => kind), ["turnedOn", "alreadyOn"]);
  assert.deepEqual([isOn(biscuit), terminals.live().length, starts()], [true, live + 1, [[biscuit, maple]]]);
  const [first, second, ...others] = rows("select conversation from session where bot = 2 order by id").flat();
  assert.ok(first && first === second && !others.length);
  assert.equal(team().sessions.bot(biscuit)?.stoppedBy, null);
  assert.deepEqual(team().sessions.ordersOf(biscuit, 5)?.map(({ kind }) => kind), ["start", "stop"]);
  assert.deepEqual(team().board.permissions(maple)?.lastOrder, { kind: "start", on: { bot: biscuit, name: "biscuit" }, atMilliseconds: now() });
});

test("why a bot is off says if another may turn it on, and a refusal changes nothing", async (context) => {
  const cases: readonly [string, (world: World) => unknown, string][] = [
    ["the user", ({ team }) => team().sessions.turnOff(biscuit, null, 1), "offByUser"],
    ["the user, after a bot", async ({ stop, team }) => (await stop(biscuit), team().sessions.turnOff(biscuit, null, 1)), "offByUser"],
    ["keep it off", async ({ stop, team }) => (await stop(biscuit), team().sessions.keepOff(biscuit, 1)), "offByUser"],
    ["another bot", async ({ stop, team }) => (team().board.setOperator(cedar, true, 1), stop(biscuit, cedar)), "offByAnother"],
    ["a closed terminal", ({ team }) => team().sessions.turnOff(biscuit, "terminal closed", 1), "offByApp"],
    ["a conversation that didn't open", ({ team }) => team().sessions.turnOff(biscuit, "conversation not opened", 1), "offByApp"],
    ["no conversation chosen", ({ team }) => team().sessions.turnOff(biscuit, "conversation not chosen", 1), "offByApp"],
    ["a limit", ({ team }) => team().sessions.turnOff(biscuit, "not opened after a limit", 1), "offByApp"],
    ["opened too often", ({ team }) => team().sessions.turnOff(biscuit, "opened too often", 1), "turnedOn"],
  ];
  for (const [name, turnOff, kind] of cases) {
    const world = await starting(context);
    await turnOff(world);
    await world.look(biscuit);
    const before = world.rows("select * from bot where id = 2");
    assert.equal((await world.start(biscuit)).kind, kind, name);
    if (kind !== "turnedOn") assert.deepEqual([world.rows("select * from bot where id = 2"), world.starts()], [before, []], name);
  }
});

test("a bot that was never on is turned on only by the user", async (context) => {
  const { stop, start, write } = await starting(context);
  await stop(biscuit);
  write("delete from session where bot = 2; update bot set off_by = null where id = 2");
  assert.deepEqual(await start(biscuit), { kind: "neverOn" });
  write("update bot set off_reason = 'opened too often' where id = 2");
  assert.deepEqual(await start(biscuit), { kind: "neverOn" });
  // The user turned it on, and no terminal ever opened.
  write("insert into session (bot, opened_ms, ended_ms) values (2, 1, 2)");
  assert.deepEqual(await start(biscuit), { kind: "neverOn" });
});

test("each other refusal of a start saves nothing", async (context) => {
  const cases: readonly [string, (world: World) => Promise<{ readonly kind: string }>][] = [
    ["mayNotStart", ({ start }) => start(biscuit, cedar)],
    ["mayNotStart", ({ start, team }) => (team().board.setOperator(maple, false, 2), start(biscuit))],
    ["itself", ({ start }) => start(maple)],
    ["notFound", ({ start }) => start(9)],
    ["notFound", ({ start, team, write }) => (team().store.createProject({ name: "two", cardPrefix: "TWO" }), write("update bot set project = 2 where id = 2"), start(biscuit))],
    ["callerNotFound", ({ start, write }) => (write("update session set ended_ms = 1 where bot = 1"), start(biscuit))],
    ["callerNotFound", ({ start, write }) => (write("update bot set is_on = 0 where id = 1"), start(biscuit))],
    ["botArchived", ({ start, write }) => (write("update bot set is_on = 0, pinned_ms = null, archived_ms = 5 where id = 2"), start(biscuit))],
    ["alreadyOn", ({ start }) => start(cedar)],
  ];
  for (const [kind, ask] of cases) {
    const world = await starting(context);
    await world.stop(biscuit);
    assert.equal((await ask(world)).kind, kind, kind);
    assert.deepEqual([world.starts(), world.isOn(biscuit)], [[], false], kind);
  }
  const { start, stop, write, starts } = await starting(context);
  await stop(biscuit);
  write("update bot set removing_ms = 1 where id = 2");
  assert.ok(["beingRemoved", "notFound"].includes((await start(biscuit)).kind));
  assert.deepEqual(starts(), []);
});

test("what changes while the app looks for obstacles is read again before the terminal opens", async (context) => {
  const cases: readonly [string, (world: World) => unknown][] = [
    ["mayNotStart", ({ team }) => team().board.setOperator(maple, false, 2)],
    ["offByUser", ({ team }) => team().sessions.keepOff(biscuit, 1)],
    ["callerNotFound", ({ write }) => write("update session set ended_ms = 1 where bot = 1")],
    ["limitOfBot", ({ savedStart, now }) => [1, 2, 3].forEach(() => savedStart(biscuit, cedar, now()))],
  ];
  for (const [kind, change] of cases) {
    const world = await starting(context);
    await world.stop(biscuit);
    const live = world.terminals.live().length;
    const { startRefusal } = world.team().sessions;
    context.mock.method(world.team().sessions, "startRefusal", (...asked: Parameters<typeof startRefusal>) => {
      const refusal = startRefusal(...asked);
      change(world);
      return refusal;
    });
    assert.equal((await world.start(biscuit)).kind, kind);
    assert.deepEqual([world.isOn(biscuit), world.terminals.live().length], [false, live], kind);
  }
});

test("bots start the same one 3 times in an hour, and one bot starts 20 in a day", async (context) => {
  const { start, stop, savedStart, now, clock } = await starting(context);
  await stop(biscuit);
  const first = now() - hour + 1000;
  [first, now() - 5, now() - 4].forEach((at) => savedStart(biscuit, cedar, at));
  assert.deepEqual(await start(biscuit), { kind: "limitOfBot", untilMilliseconds: first + hour });
  clock.now = first + hour;
  assert.equal((await start(biscuit)).kind, "turnedOn");
  const oldest = now();
  await stop(biscuit);
  clock.now += hour;
  for (let count = 0; count < 19; count += 1) savedStart(cedar, maple, now());
  assert.deepEqual(await start(biscuit), { kind: "limitOfCaller", untilMilliseconds: oldest + 24 * hour });
  clock.now = oldest + 24 * hour;
  assert.equal((await start(biscuit)).kind, "turnedOn");
});

test("a stop that arrives while the bot opens closes that terminal, and the bot stays off", async (context) => {
  const { start, stop, isOn, terminals } = await starting(context);
  await stop(biscuit);
  const live = terminals.live().length;
  const [started, stopped] = await Promise.all([start(biscuit), stop(biscuit)]);
  assert.deepEqual([started.kind, stopped.kind, isOn(biscuit), terminals.live().length], ["turnedOn", "stopped", false, live]);
});

const seen = async (kinds: readonly string[]) => {
  let looks = 0;
  let waited = 0;
  const live = { startAsBot: async () => ({ kind: "turnedOn" }), bots: () => [{ id: 2, state: { kind: kinds[Math.min(looks++, kinds.length - 1)] } }] } as never;
  const answer = await createStartBotCommand({ store: { botsBeside: () => [{ id: 2, name: "biscuit" }] as never }, live, wait: async (milliseconds) => void (waited += milliseconds) })(7, { kind: "startBot", bot: "biscuit" });
  return [answer?.kind === "botStarted" && answer.now, waited];
};

test("the command says what it saw of the bot, waits up to 20 s, and never says ready before", async () => {
  assert.deepEqual(await seen(["waiting", "opening", "starting", "ready"]), ["ready", 1500]);
  assert.deepEqual(await seen(["opening", "asking"]), ["waitsForUser", 500]);
  assert.deepEqual([await seen(["opening"]), await seen(["off"]), await seen(["stuck"])], [["opening", 20_000], ["off", 0], ["notOpened", 0]]);
  assert.match(startBotText({ kind: "botStarted", bot: "biscuit", now: "waitsForUser" }), /waits for the user/);
});

test("each refusal of the command says who can turn the bot on, and that nothing was started", async () => {
  const told: unknown[] = [];
  const ask = (answer: object, bot = "biscuit") =>
    createStartBotCommand({ store: { botsBeside: () => [{ id: 2, name: "biscuit" }] as never }, live: { startAsBot: async (asked: unknown) => (told.push(asked), answer), bots: () => [] } as never, wait: async () => assert.fail() })(7, { kind: "startBot", bot });
  const texts = async (...answers: readonly object[]) => Promise.all(answers.map(async (answer) => { const said = await ask(answer); return said?.kind === "refused" ? said.reason : said; }));
  assert.deepEqual(await texts({ kind: "neverOn" }, { kind: "offByUser" }, { kind: "offByAnother", name: "cedar" }, { kind: "offByApp", reason: "terminal closed" }, { kind: "limitOfBot", untilMilliseconds: 0 }, { kind: "callerNotFound" }), [
    "biscuit was never on. The first time, only the user can turn it on. Nothing was started.",
    "The user turned biscuit off. Only the user can turn it on. Nothing was started.",
    "cedar stopped biscuit. Only the bot that stopped it or the user can turn it on. Nothing was started.",
    "biscuit is off, because somebody closed its terminal. Only the user can turn it on. Nothing was started.",
    "Bots already started biscuit 3 times in 1 hour. It can be started again after 1970-01-01T00:00:00.000Z. Nothing was started.",
    null,
  ]);
  await ask({ kind: "notFound" }, "walnut");
  assert.deepEqual(told.at(-1), { session: 7, bot: 0 });
});

test("guild bots says who stopped a bot, why the app turned it off, and which one waits for the user", () => {
  const stoppedBy = { order: 1, bot: 1, name: "maple", reason: "secret reason", atMilliseconds: 1 };
  const notes = [{ kind: "off", reason: "stopped by a bot", stoppedBy }, { kind: "off", reason: "terminal closed" }, { kind: "off", reason: null }, { kind: "asking" }, { kind: "ready" }] as const;
  assert.deepEqual(notes.map(noteOfState), ["maple stopped it", "somebody closed its terminal", null, "waits for the user", null]);
  const bot = { name: "biscuit", agent: "claude", description: "", isOn: false };
  assert.equal(textOf({ kind: "bots", bots: [{ ...bot, note: "maple stopped it" }, bot] }), "biscuit  claude  off (maple stopped it)\nbiscuit  claude  off");
  assert.deepEqual([actionOf(["start", "biscuit"]), actionOf(["start"]), actionOf(["start", "biscuit", "now"])], [{ kind: "startBot", bot: "biscuit" }, null, null]);
});
