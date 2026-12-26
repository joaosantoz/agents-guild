import assert from "node:assert/strict";
import test from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { TerminalsError } from "../server/core/ports/terminals.ts";
import { deliveringWorld, emptyBox } from "./delivering-world.ts";

const menu = ["This session is 5d old and 250k tokens.", "", "❯ 1. Resume from summary (instant, recommended)", "  2. Resume full session as-is", "", "Enter to confirm · Esc to cancel", ""].join("\n");

type World = Awaited<ReturnType<typeof deliveringWorld>>;

function openAgain(world: World, screen: string | null = null, bot = 1): string {
  const { sessions } = world.team();
  const session = sessions.bot(bot)?.session ?? assert.fail();
  world.terminals.finish(world.terminalOf(bot), { reason: "killed", exitCode: null });
  sessions.end(session.id, world.clock.now, null);
  world.openBot(bot);
  const address = world.terminalOf(bot);
  if (screen !== null) world.terminals.screens.set(address, screen);
  return address;
}

const stateIn = (world: World) => world.sessions().stateOf(1, world.shown().find(({ session }) => session.address.terminal === world.terminalOf(1)) ?? null)?.kind;

test("only a menu at the end of the screen is one, also in a narrow terminal", () => {
  const { hasOpenMenu = () => assert.fail() } = createClaude(["claude"]);
  const seen = [menu, "│ Enter to confirm · Esc to │\n│ cancel │\n╰────╯", "enter to confirm · esc to can\ncel", `${menu}\n${emptyBox}`, emptyBox, "❯ enter to confirm · esc to cancel\n  ? for shortcuts"].map(hasOpenMenu);
  assert.deepEqual(seen, [true, true, true, false, false, false]);
});

test("a menu holds the first message of a conversation that opened again, and it goes once after the answer", async (context) => {
  const world = await deliveringWorld(context);
  const address = openAgain(world, menu);
  world.fromUser("hello", 1);
  await world.look(1);
  assert.deepEqual([world.terminals.sent, world.states(), world.rows("select tries from delivery").flat(), stateIn(world)], [[], ["waiting"], [0], "asking"]);
  assert.equal(world.queue().whyWaits(1).get("ant")?.kind, "questionOpen");
  await world.advance(60_000);
  assert.deepEqual([world.terminals.sent, world.states(), stateIn(world)], [[], ["waiting"], "asking"]);
  world.terminals.screens.set(address, emptyBox);
  await world.advance(6000);
  assert.deepEqual([world.terminals.sent.length, world.states(), stateIn(world)], [1, ["sending"], "ready"]);
});

test("a held bot reads its screen each 5 s, also when hc has many changes", async (context) => {
  const world = await deliveringWorld(context);
  openAgain(world, menu);
  world.fromUser("hello", 1);
  await world.look(1);
  const before = world.terminals.screensRead;
  for (let count = 0; count < 20; count += 1) await world.look(1);
  assert.equal(world.terminals.screensRead, before);
  await world.advance(20_000);
  assert.equal(world.terminals.screensRead, before + 4);
});

test("the bot stops asking after the answer, also when its message was cancelled", async (context) => {
  const world = await deliveringWorld(context);
  const address = openAgain(world, menu);
  world.fromUser("hello", 1);
  await world.look(1);
  assert.equal(world.queue().cancel(1), true);
  await world.settle();
  world.terminals.screens.set(address, emptyBox);
  await world.advance(6000);
  assert.deepEqual([stateIn(world), world.terminals.sent], ["ready", []]);
  const { screensRead } = world.terminals;
  await world.advance(60_000);
  assert.equal(world.terminals.screensRead, screensRead);
});

for (const [name, breakScreen] of [
  ["is empty", (world: World) => void world.terminals.screens.set(world.terminalOf(1), " \n\n")],
  ["can't be read", (world: World) => void (world.terminals.onScreen = () => { throw new TerminalsError("unavailable", false); })],
] as const) {
  test(`a screen that ${name} holds the message, and after 10 s the bot asks`, async (context) => {
    const world = await deliveringWorld(context);
    const address = openAgain(world);
    breakScreen(world);
    world.fromUser("hello", 1);
    await world.look(1);
    assert.deepEqual([world.terminals.sent, world.states(), stateIn(world)], [[], ["waiting"], "ready"]);
    await world.advance(11_000);
    assert.deepEqual([world.terminals.sent, world.states(), stateIn(world)], [[], ["waiting"], "asking"]);
    world.terminals.onScreen = () => undefined;
    world.terminals.screens.set(address, emptyBox);
    await world.advance(6000);
    assert.deepEqual([world.terminals.sent.length, stateIn(world)], [1, "ready"]);
  });
}

test("after a key that answers the menu, the next keys are of the box, until the screen shows the menu again", async (context) => {
  const world = await deliveringWorld(context);
  const address = openAgain(world, menu);
  world.fromUser("hello", 1);
  await world.look(1);
  const { session } = world.terminals.records.find((one) => one.session.address.terminal === address) ?? assert.fail();
  const after = (keys: string) => {
    world.menus.typed(session, keys);
    return stateIn(world);
  };
  assert.deepEqual([after("\u001b[B"), after("\r")], ["asking", "ready"]);
  await world.advance(6000);
  assert.deepEqual([stateIn(world), after("2"), world.terminals.sent], ["asking", "ready", []]);
});

test("a terminal that ended isn't shown asking", async (context) => {
  const world = await deliveringWorld(context);
  const address = openAgain(world, menu);
  world.fromUser("hello", 1);
  await world.look(1);
  world.terminals.finish(address, { reason: "exited", exitCode: 1 });
  assert.equal(world.menus.shownIn(world.terminals.records).find(({ session }) => session.address.terminal === address)?.status?.state, "idle");
});

test("nothing is typed if a bot with work in the background was turned off while the screen was read", async (context) => {
  const world = await deliveringWorld(context);
  openAgain(world);
  world.status(1, "working");
  world.resting.cached.add(1);
  world.terminals.onScreen = () => world.team().sessions.turnOff(1, null, world.clock.now);
  world.fromUser("hello", 1);
  await world.look(1);
  assert.deepEqual([world.terminals.screensRead, world.terminals.sent], [1, []]);
});

test("a new conversation, and one that already received a message, don't read the screen", async (context) => {
  const world = await deliveringWorld(context);
  world.fromUser("hello", 1);
  await world.look(1);
  assert.deepEqual([world.terminals.sent.length, world.terminals.screensRead], [1, 0]);
  openAgain(world, null, 2);
  world.write("update session set conversation_ms = opened_ms + 1 where ended_ms is null and bot = 2");
  world.fromUser("hello", 2);
  await world.look(2);
  assert.deepEqual([world.terminals.sent.length, world.terminals.screensRead], [2, 0]);
});

test("a chosen old conversation reads the screen too", async (context) => {
  const world = await deliveringWorld(context);
  world.write("update session set is_chosen = 1 where bot = 1");
  world.terminals.screens.set(world.terminalOf(1), menu);
  world.fromUser("hello", 1);
  await world.look(1);
  assert.deepEqual([world.terminals.sent, world.states()], [[], ["waiting"]]);
});

for (const [name, change] of [
  ["a key was typed", (world: World) => void world.uses.set(world.terminalOf(1), 1)],
  ["the agent began to work", (world: World) => world.status(1, "working")],
  ["the bot was turned off", (world: World) => world.team().sessions.turnOff(1, null, world.clock.now)],
  ["the team was paused", (world: World) => world.team().queue.pause(world.clock.now)],
] as const) {
  test(`nothing is typed if ${name} while the screen was read`, async (context) => {
    const world = await deliveringWorld(context);
    openAgain(world);
    world.terminals.onScreen = () => change(world);
    world.fromUser("hello", 1);
    await world.look(1);
    assert.deepEqual([world.terminals.screensRead, world.terminals.sent, world.states()], [1, [], ["waiting"]]);
  });
}

test("an agent that can lose a message at any time has its screen read before each one, also while it is open", async (context) => {
  const agent = { ...createClaude(["claude"]), looksBeforeEachMessage: true, hasOpenMenu: (screen: string) => screen !== emptyBox };
  const world = await deliveringWorld(context, ["ant"], undefined, agent);
  const address = world.terminalOf(1);
  world.terminals.screens.set(address, emptyBox);
  world.fromUser("one", 1);
  await world.look(1);
  assert.equal(world.terminals.sent.length, 1);
  world.receives(1);
  world.tell(1, { kind: "ended", how: "complete", reason: null, isTemporary: false });
  world.status(1, "done");
  world.terminals.screens.set(address, "> draft");
  world.fromUser("two", 1);
  await world.look(1);
  await world.advance(60_000);
  assert.deepEqual([world.terminals.sent.length, world.states()], [1, ["finished", "waiting"]]);
  assert.deepEqual([stateIn(world), world.queue().whyWaits(2).get("ant")], ["asking", { kind: "boxMayHaveText", because: "typed text" }]);
  world.terminals.screens.set(address, emptyBox);
  await world.advance(6000);
  assert.deepEqual([world.terminals.sent.length, world.states()], [2, ["finished", "sending"]]);
});
