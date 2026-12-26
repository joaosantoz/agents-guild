import assert from "node:assert/strict";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { BotOrdersAnswer } from "../contract/team.ts";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { TerminalsError } from "../server/core/ports/terminals.ts";
import { createBoard } from "../server/core/team/board.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import { writeInRoom } from "./room-messages.ts";
import { createStopCommand } from "../server/core/team/stop-command.ts";
import { botOperatorRoutes } from "../server/http/bot-starts.ts";
import type { Answer } from "../server/http/routes.ts";
import { teamRoutes } from "../server/http/team.ts";
import { place } from "./bot-start-world.ts";
import { runAs, sessions as openSessions, teamIn } from "./command-team.ts";
import { deliveringWorld } from "./delivering-world.ts";
import { skip, states, teamOf, within } from "./queue-team.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

const [maple, biscuit, cedar] = [1, 2, 3];
const reason = "It deletes files outside its folder";
const idle = () => false;

async function stopping(context: TestContext) {
  const world = await deliveringWorld(context, ["maple", "biscuit", "cedar"]);
  assert.equal(world.team().board.setOperator(maple, true, 1), "changed");
  const stopBot = (bot: number, { session = maple, isChanging = idle } = {}) => world.sessions().stopAsBot({ session, bot, reason }, isChanging);
  const state = (bot: number) => world.sessions().stateOf(bot, null);
  const orders = () => world.rows("select bot, author, kind, reason from bot_order");
  const isOn = (bot: number) => world.team().sessions.bot(bot)?.isOn;
  return { ...world, stopBot, state, orders, isOn };
}

test("a bot with the permission stops another: the terminal closes, the conversation stays, and the state says who, when and why", async (context) => {
  const { stopBot, state, orders, terminals, team, clock } = await stopping(context);
  assert.deepEqual(await stopBot(biscuit), { kind: "stopped", isClosed: true });
  assert.deepEqual(terminals.closed, ["t2"]);
  assert.deepEqual(state(biscuit), { kind: "off", reason: "stopped by a bot", stoppedBy: { order: 1, bot: maple, name: "maple", reason, atMilliseconds: clock.now } });
  assert.match(team().sessions.lastConversation(biscuit) ?? "", /^talk of /);
  assert.deepEqual(orders(), [[biscuit, maple, "stop", reason]]);
});

test("each refusal of a stop changes nothing", async (context) => {
  const cases: readonly [string, (world: Awaited<ReturnType<typeof stopping>>) => Promise<unknown>][] = [
    ["mayNotStop", ({ stopBot }) => stopBot(maple, { session: biscuit })],
    ["mayNotStop", ({ stopBot, team }) => (team().board.setOperator(maple, false, 2), stopBot(biscuit))],
    ["itself", ({ stopBot }) => stopBot(maple)],
    ["notFound", ({ stopBot }) => stopBot(9)],
    ["notFound", ({ stopBot, team, write }) => (team().store.createProject({ name: "two", cardPrefix: "TWO" }), write("update bot set project = 2 where id = 3"), stopBot(cedar))],
    ["callerNotFound", ({ stopBot, write }) => (write("update session set ended_ms = 1 where id = 1"), stopBot(biscuit))],
    // Its terminal can take long to close after it was turned off.
    ["callerNotFound", ({ stopBot, write }) => (write("update bot set is_on = 0 where id = 1"), stopBot(biscuit))],
    ["callerNotFound", ({ stopBot, write }) => (write("update bot set removing_ms = 1 where id = 1"), stopBot(biscuit))],
    ["beingRemoved", ({ stopBot, write }) => (write("update bot set removing_ms = 1 where id = 2"), stopBot(biscuit))],
    ["botArchived", ({ stopBot, write }) => (write("update bot set is_on = 0, pinned_ms = null, archived_ms = 5 where id = 2"), stopBot(biscuit))],
    ["alreadyOff", ({ stopBot, team }) => (team().sessions.turnOff(biscuit, null, 1), stopBot(biscuit))],
    ["modelChanging", ({ stopBot }) => stopBot(biscuit, { isChanging: () => true })],
  ];
  for (const [kind, ask] of cases) {
    const world = await stopping(context);
    assert.deepEqual(await ask(world), { kind }, kind);
    assert.deepEqual([world.orders(), world.terminals.closed], [[], []], kind);
  }
});

test("the permission taken back, or a stop of the user, while the stop waits for its turn is what counts", async (context) => {
  for (const [before, kind] of [["permission", "mayNotStop"], ["user", "alreadyOff"], ["caller", "callerNotFound"]] as const) {
    const { stopBot, sessions, team, orders, state } = await stopping(context);
    const looking = sessions().look(biscuit);
    const byUser = before === "user" ? sessions().turnOff(biscuit) : null;
    const asked = stopBot(biscuit);
    if (before === "permission") team().board.setOperator(maple, false, 2);
    if (before === "caller") team().sessions.end(maple, 2, null);
    await Promise.all([looking, byUser]);
    assert.deepEqual([await asked, orders()], [{ kind }, []]);
    if (before === "user") assert.deepEqual(state(biscuit), { kind: "off", reason: null });
  }
});

test("two bots that stop the same one at once make one stop", async (context) => {
  const { stopBot, team, orders } = await stopping(context);
  team().board.setOperator(cedar, true, 1);
  const results = await Promise.all([stopBot(biscuit), stopBot(biscuit, { session: cedar })]);
  assert.deepEqual([results.map(({ kind }) => kind), orders()], [["stopped", "alreadyOff"], [[biscuit, maple, "stop", reason]]]);
});

test("of two bots that stop each other at once, only the first does it", async (context) => {
  const { stopBot, team, isOn } = await stopping(context);
  team().board.setOperator(biscuit, true, 1);
  const results = await Promise.all([stopBot(biscuit), stopBot(maple, { session: biscuit })]);
  assert.deepEqual([results.map(({ kind }) => kind), isOn(maple), isOn(biscuit)], [["stopped", "callerNotFound"], true, false]);
});

test("what the user or the app does later replaces the stop of a bot, and its history stays", async (context) => {
  const later: readonly [string, (world: Awaited<ReturnType<typeof stopping>>) => unknown, string | null][] = [
    ["the user turns it off", ({ sessions }) => sessions().turnOff(biscuit), null],
    ["the app turns it off", ({ team }) => team().sessions.turnOff(biscuit, "conversation not opened", 5), "conversation not opened"],
    ["its removal starts", ({ team }) => team().sessions.startRemoval(biscuit, 5), null],
    ["the user turns it on", ({ openBot }) => openBot(biscuit), null],
  ];
  for (const [name, change, offReason] of later) {
    const world = await stopping(context);
    await world.stopBot(biscuit);
    await change(world);
    const bot = world.team().sessions.bot(biscuit);
    assert.deepEqual([bot?.offReason, bot?.stoppedBy, world.orders().length], [offReason, null, 1], name);
  }
});

test("a stop while the terminal opens leaves none alive", async (context) => {
  const { stopBot, sessions, terminals, state } = await stopping(context);
  await sessions().turnOff(biscuit);
  const gate = Promise.withResolvers<void>();
  terminals.onOpen = async (open) => {
    await gate.promise;
    return open();
  };
  const opening = sessions().turnOn(biscuit);
  const asked = stopBot(biscuit);
  gate.resolve();
  assert.deepEqual([(await opening).kind, await asked], ["turnedOn", { kind: "stopped", isClosed: true }]);
  assert.deepEqual([terminals.live().length, state(biscuit)?.kind], [2, "off"]);
});

test("a stop stays after a restart, and the bot doesn't open", async (context) => {
  const { stopBot, sessions, state, start, stop, team, terminals } = await stopping(context);
  terminals.ignoresClose = true;
  assert.deepEqual(await stopBot(biscuit), { kind: "stopped", isClosed: false });
  assert.deepEqual(state(biscuit), { kind: "turningOff" });
  await stop();
  await start();
  terminals.ignoresClose = false;
  await sessions().look(biscuit);
  await sessions().look(biscuit);
  assert.deepEqual([state(biscuit)?.kind, terminals.live().length, terminals.opened.length], ["off", 2, 0]);
  assert.equal(team().sessions.bot(biscuit)?.stoppedBy?.name, "maple");
});

test("without an answer of hc the stop is saved and says that the terminal may be open", async (context) => {
  const { stopBot, isOn, terminals } = await stopping(context);
  terminals.failsRead = new TerminalsError("timeout", false);
  assert.deepEqual(await stopBot(biscuit), { kind: "stopped", isClosed: false });
  assert.equal(isOn(biscuit), false);
});

test("a stop while a message is being typed leaves it in doubt, and nothing sends it again", async (context) => {
  const { stopBot, terminals, fromUser, look, states: saved, advance, openBot, isOn } = await stopping(context);
  const gate = Promise.withResolvers<void>();
  terminals.onSend = async () => {
    await gate.promise;
    return { kind: "unconfirmed" };
  };
  fromUser("one", biscuit);
  await look(biscuit);
  assert.deepEqual([saved(), terminals.sent.length], [["sending"], 1]);
  assert.equal((await stopBot(biscuit)).kind, "stopped");
  gate.resolve();
  await look(biscuit);
  await advance(60_000);
  await look(biscuit);
  assert.deepEqual([saved(), isOn(biscuit)], [["unconfirmed"], false]);
  openBot(biscuit);
  await look(biscuit);
  await advance(60_000);
  assert.deepEqual([saved(), terminals.sent.length], [["unconfirmed"], 1]);
});

test("each bot with a message that waits for the stopped one is told once who stopped it, without the reason", async (context) => {
  const { stopBot, fromBot, fromUser, rows, states: saved } = await stopping(context);
  fromBot(cedar, biscuit);
  fromBot(cedar, biscuit);
  fromUser("one", biscuit);
  await stopBot(biscuit);
  await stopBot(biscuit);
  assert.deepEqual(rows("select delivery.bot, message.text from delivery join message on message.id = delivery.message where message.author = 'app'"), [[cedar, "maple stopped biscuit. Your messages to biscuit wait until it is turned on again."]]);
  assert.deepEqual(saved().slice(0, 3), ["waiting", "waiting", "waiting"]);
});

test("the Inbox has a line since the stop, also when the terminal closed later, until the user does something", async (context) => {
  const { stopBot, team, clock, sessions, terminals } = await stopping(context);
  clock.now += 5000;
  const sinceMilliseconds = clock.now;
  terminals.ignoresClose = true;
  await stopBot(biscuit);
  terminals.ignoresClose = false;
  clock.now += 5000;
  await sessions().look(biscuit);
  const off = () => team().inbox.troubles(clock.now).off;
  assert.deepEqual([team().sessions.bot(biscuit)?.session, off()], [null, [{ bot: biscuit, reason: "stopped by a bot", waiting: { cards: 0, messages: 0, rooms: 0 }, sinceMilliseconds }]]);
  await sessions().turnOff(biscuit);
  assert.deepEqual(off(), []);
});

test("the last 5 stops come newest first, with the name of now, also of a bot that was removed", async (context) => {
  const { stopBot, openBot, team, clock } = await stopping(context);
  for (let count = 0; count < 6; count += 1) {
    clock.now += 1000;
    await stopBot(biscuit);
    openBot(biscuit);
  }
  team().store.renameBot(maple, "willow");
  assert.equal(team().store.removeBot(maple, clock.now), "removed");
  const found = team().sessions.ordersOf(biscuit, 5) ?? assert.fail();
  assert.deepEqual(found.map(({ id }) => id), [6, 5, 4, 3, 2]);
  assert.deepEqual(found[0], { id: 6, kind: "stop", author: { bot: maple, name: "willow" }, reason, atMilliseconds: clock.now });
  assert.deepEqual([team().sessions.ordersOf(cedar, 5), team().sessions.ordersOf(maple, 5)], [[], null]);
});

test("Keep it off puts the mark of the user in the place of the stop that the page showed, also when it is asked twice", async (context) => {
  const { stopBot, team, orders, state } = await stopping(context);
  await stopBot(biscuit);
  const keep = (order: number, bot = biscuit) => team().sessions.keepOff(bot, order);
  assert.deepEqual([keep(9), keep(1, cedar), keep(1, 9)], ["changed", "changed", "notFound"]);
  assert.equal(team().sessions.bot(biscuit)?.stoppedBy?.order, 1);
  const route = teamRoutes({ keepOff: (bot: number, order: number) => team().sessions.keepOff(bot, order) } as never, {} as never).find(({ pattern }) => pattern === "/api/team/bots/:id/keep-off");
  const ask = async (id: string, body: unknown) => ((await route?.answer({ parameters: { id }, body } as never)) as Answer | undefined)?.status;
  assert.deepEqual([await ask("2", {}), await ask("2", { order: "1" }), await ask("2", { order: 9 }), await ask("9", { order: 1 })], [400, 400, 409, 404]);
  assert.deepEqual([await ask("2", { order: 1 }), await ask("2", { order: 1 })], [204, 204]);
  team().sessions.turnOff(cedar, null, 5);
  assert.equal(keep(1, cedar), "changed");
  assert.deepEqual([state(biscuit), orders().length], [{ kind: "off", reason: null }, 1]);
});

test("Keep it off is refused, and changes nothing, when the bot changed after the page showed it", async (context) => {
  const later: readonly [string, (world: Awaited<ReturnType<typeof stopping>>) => unknown, string][] = [
    ["it was turned on", ({ openBot }) => openBot(biscuit), "changed"],
    ["it was turned on and stopped again", async ({ openBot, stopBot }) => (openBot(biscuit), stopBot(biscuit)), "changed"],
    ["the app turned it off", ({ team }) => team().sessions.turnOff(biscuit, "conversation not opened", 5), "changed"],
    ["its removal started", ({ team }) => team().sessions.startRemoval(biscuit, 5), "beingRemoved"],
  ];
  for (const [name, change, answer] of later) {
    const world = await stopping(context);
    await world.stopBot(biscuit);
    await change(world);
    const before = world.rows("select * from bot where id = 2");
    assert.equal(world.team().sessions.keepOff(biscuit, 1), answer, name);
    assert.deepEqual(world.rows("select * from bot where id = 2"), before, name);
  }
});

test("the last bot that one turned off is told to its profile, with the name of now", async (context) => {
  const { stopBot, team, clock } = await stopping(context);
  const last = (bot: number) => team().board.permissions(bot)?.lastOrder;
  assert.equal(last(maple), null);
  await stopBot(biscuit);
  clock.now += 1000;
  await stopBot(cedar);
  team().store.renameBot(cedar, "willow");
  assert.deepEqual([last(maple), last(cedar)], [{ kind: "stop", on: { bot: cedar, name: "willow" }, atMilliseconds: clock.now }, null]);
});

test("the Inbox counts the cards, messages and rooms that wait for a bot that another stopped, and only for that one", async (context) => {
  const { stopBot, team, clock, fromUser, fromBot, look, advance, states: saved, terminals } = await stopping(context);
  const off = () => team().inbox.troubles(clock.now).off;
  terminals.onSend = async () => ({ kind: "unconfirmed" });
  fromUser("in doubt", biscuit);
  await look(biscuit);
  await advance(60_000);
  await look(biscuit);
  await stopBot(biscuit);
  fromUser("one", biscuit);
  fromBot(cedar, biscuit);
  assert.equal(team().rooms.createRoom({ project: 1, name: "plans", members: [maple, biscuit] }, clock.now).kind, "created");
  writeInRoom(team().rooms, 1, "@biscuit one", clock.now);
  const created = createBoard(team().board, () => clock.now).create({ kind: "user" }, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: biscuit, ideaOf: null });
  assert.equal(created.kind, "created");
  const key = { project: 1, number: 1 };
  const last = team().board.history(key).at(-1) ?? assert.fail();
  const start = { request: crypto.randomUUID(), version: team().board.card(key)?.version ?? 0, lastLine: { source: last.source, id: last.id }, check: null, missing: null };
  assert.equal(createRuns(team().board, () => clock.now, () => null, "/t/bin/guild").start(key, start).kind, "started");
  assert.deepEqual(off()[0]?.waiting, { cards: 1, messages: 2, rooms: 1 });
  assert.deepEqual(saved(), ["unconfirmed", "waiting", "waiting", "waiting", "waiting"]);
  team().sessions.turnOff(cedar, "terminal closed", clock.now);
  assert.deepEqual(off().map(({ bot, waiting }) => [bot, waiting !== undefined]), [[biscuit, true], [cedar, false]]);
});

test("only the page gives the permission, which stays after a restart and leaves with the bot, and a restored copy opens without it", async (context) => {
  const { root, team, path, open } = await place(context, { starters: [] });
  const has = (bot: number, from = team()) => from.board.permissions(bot)?.isOperator;
  const page = { setOperator: (project: number, bot: number, isOperator: boolean) => (project === 1 ? team().board.setOperator(bot, isOperator, 5) : "notFound" as const) };
  const routes = botOperatorRoutes(page);
  const ask = (bot: string, body: unknown) => (routes[0]?.answer({ parameters: { id: bot }, body } as never) as Answer | undefined)?.status;
  const given = { project: 1, isOperator: true };
  assert.deepEqual([ask("2", {}), ask("2", { project: 1 }), ask("x", given), ask("9", given), ask("2", { ...given, project: 2 })], [400, 400, 404, 404, 404]);
  assert.deepEqual([ask("2", given), ask("2", given), has(biscuit), has(maple)], [204, 204, true, false]);
  team().board.setManager(cedar, true, 5);
  assert.deepEqual([has(cedar), team().board.permissions(biscuit)?.isManager, team().board.permissions(biscuit)?.isStarter], [false, false, false]);
  writeIn(path, "update bot set removing_ms = 1 where id = 1");
  assert.equal(ask("1", given), 409);
  assert.equal((await team().store.copyDaily("2026-12-25")).kind, "made");
  const copy = join(root, "restored");
  mkdirSync(copy, { mode: 0o700 });
  copyFileSync(join(root, "team", "copies", "team-2026-12-25.db"), join(copy, "team.db"));
  assert.equal(has(biscuit, await open(readMigrations(), copy)), false);
  assert.equal(has(biscuit), true);
  assert.deepEqual([ask("2", { ...given, isOperator: false }), has(biscuit)], [204, false]);
  ask("2", given);
  assert.equal(team().store.removeBot(biscuit, 7), "removed");
  assert.deepEqual(rowsIn(path, "select bot, name from permission"), [[cedar, "manage the board"]]);
});

test("an update keeps the permissions and gives the new one to nobody", async (context) => {
  const older = readMigrations().slice(0, 47);
  const { path, team, open } = await place(context, { migrations: older });
  await team().close();
  await open(readMigrations());
  assert.deepEqual(rowsIn(path, "select bot, name from permission"), [[biscuit, "start cards"]]);
});

test("the command asks for a reason, reads the permission first, and says each refusal", async () => {
  const told: unknown[] = [];
  let answer: object = { kind: "stopped", isClosed: true };
  const bots = [{ id: 2, name: "biscuit" }] as never;
  const ask = createStopCommand({ store: { botsBeside: () => bots }, live: { stopAsBot: async (asked) => (told.push(asked), answer as never) } });
  const stop = (bot: string, text: string) => ask(7, { kind: "stopBot", bot, reason: text });
  assert.deepEqual([(await stop("biscuit", " \n "))?.kind, (await stop("biscuit", "x".repeat(501)))?.kind, told], ["refused", "refused", []]);
  assert.deepEqual(await stop("biscuit", ` ${"é".repeat(500)} `), { kind: "botStopped", bot: "biscuit", isClosed: true });
  answer = { kind: "notFound" };
  assert.deepEqual(await stop("walnut", reason), { kind: "refused", reason: "There is no other bot walnut in this project. Nothing was stopped." });
  assert.deepEqual(told, [{ session: 7, bot: 2, reason: "é".repeat(500) }, { session: 7, bot: 0, reason }]);
  answer = { kind: "callerNotFound" };
  assert.equal(await stop("biscuit", reason), null);
  for (const [kind, text] of [["mayNotStop", /only the user gives/], ["beingRemoved", /is being removed/], ["alreadyOff", /is already off/], ["botArchived", /is archived\. Only the user can bring it back/], ["modelChanging", /model of biscuit is being changed/]] as const) {
    answer = { kind };
    const refusal = await stop("biscuit", reason);
    assert.ok(refusal?.kind === "refused" && text.test(refusal.reason) && refusal.reason.endsWith("Nothing was stopped."), kind);
  }
});

test("guild stop is refused without --reason and where the server follows no bot", async (context) => {
  const team = await teamIn(context);
  writeIn(team.path, openSessions);
  assert.deepEqual((await Promise.all([["stop"], ["stop", "bay"], ["stop", "bay", "--reason"], ["stop", "bay", "--reason", "x", "y"]].map((words) => runAs(team, "t1", words)))).map(({ code }) => code), [2, 2, 2, 2]);
  assert.deepEqual(await runAs(team, "t1", ["stop", "bay", "--reason", reason]), { code: 1, output: "", errors: "The server doesn't follow the bots now. Nothing was stopped.\n" });
});

test("real hc: a bot stops another in the middle of its work only with the permission, and the user, or that bot, turns it on in the same conversation", { skip, timeout: 60_000 }, async (context) => {
  const { server, session, path } = await teamOf(context, ["ant", "bay"]);
  const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
  const stateOf = (bot: number) => server.team()?.bots.find(({ id }) => id === bot)?.state;
  const conversations = () => rowsIn(path, "select conversation from session where bot = 2 order by id").flat();
  const address = server.team()?.bots.find(({ id }) => id === 2)?.address ?? assert.fail("bay has no terminal");
  await server.post("messages", { request: "00000000-0000-4000-8000-000000000001", project: 1, to: [2], text: "wait here" });
  await within(8000, () => states(path)[0] === "arrived");
  const ask = async (times: number, text = "stop bay") => {
    await server.post("messages", { request: `00000000-0000-4000-8000-00000000001${times}`, project: 1, to: [1], text });
    await within(15_000, () => rowsIn(path, "select state from delivery where bot = 1 order by id desc limit 1").flat()[0] === "finished");
  };
  await ask(1);
  assert.deepEqual([stateOf(2)?.kind, rowsIn(path, "select count(*) from bot_order")], ["ready", [[0]]]);
  const given = await fetch(`${server.origin}/api/board/bots/1/operator`, { method: "POST", headers, body: JSON.stringify({ project: 1, isOperator: true }) });
  assert.equal(given.status, 204);
  await ask(2);
  await within(8000, () => stateOf(2)?.kind === "off");
  const off = stateOf(2);
  assert.ok(off?.kind === "off" && off.stoppedBy?.name === "ant" && off.stoppedBy.reason === "It works too long");
  const { orders } = (await (await fetch(`${server.origin}/api/team/bots/2/orders`, { headers })).json()) as BotOrdersAnswer;
  assert.deepEqual(orders.map(({ kind, author }) => [kind, author.name]), [["stop", "ant"]]);
  assert.ok(!session.run("ls", "--json").includes(`"${address}"`) || JSON.parse(session.run("get", "--json", address)).alive === false, "the terminal of bay is open");
  assert.equal((await server.post("bots/2/start")).status, 202);
  await within(8000, () => stateOf(2)?.kind === "ready");
  await ask(3);
  await within(8000, () => stateOf(2)?.kind === "off");
  await ask(4, "start bay");
  await within(8000, () => stateOf(2)?.kind === "ready");
  assert.deepEqual(rowsIn(path, "select kind from bot_order order by id").flat(), ["stop", "stop", "start"]);
  const [first, ...others] = conversations();
  assert.ok(first && others.length === 2 && others.every((other) => other === first), "another conversation opened");
});
