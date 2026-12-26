import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createCrashes } from "../server/core/team/crashes.ts";
import { reply, started, toTodo } from "./card-world.ts";
import { complete, deliveringWorld } from "./delivering-world.ts";

const names = ["maple", "biscuit", "pebble"];
const minute = 60_000;

type Base = Pick<Awaited<ReturnType<typeof deliveringWorld>>, "team" | "clock" | "terminals" | "terminalOf" | "openBot" | "look" | "rows">;

async function crash(world: Base, bot: number): Promise<void> {
  const session = Number(world.rows(`select id from session where bot = ${bot} and ended_ms is null`).flat()[0]);
  world.terminals.finish(world.terminalOf(bot), { reason: "serverDied", exitCode: null });
  world.team().sessions.end(session, world.clock.now, null, true);
  world.clock.now += 1000;
  world.openBot(bot);
  await world.look(bot);
}

async function working(context: TestContext) {
  const world = await deliveringWorld(context, names);
  for (const bot of [1, 2, 3]) world.fromUser("work", bot);
  await world.look(1, 2, 3);
  [1, 2, 3].forEach(world.receives);
  await world.look(1, 2, 3);
  return world;
}

const listed = ({ team }: Base) => team().crashes.open().map(({ turns }) => turns.map(({ bot }) => bot));

test("a crash right after one that the user closed doesn't enter the list of an older one", async (context) => {
  const world = await working(context);
  await crash(world, 1);
  world.clock.now += 2 * minute;
  await crash(world, 2);
  assert.equal(world.team().crashes.close(2, world.clock.now), "closed");
  world.clock.now += 10_000;
  await crash(world, 3);
  assert.deepEqual(listed(world), [[1], [3]]);
});

test("a message that was still going out at the crash is in doubt, and not in the list", async (context) => {
  const world = await deliveringWorld(context, names);
  world.fromUser("work", 1);
  await world.look(1);
  await crash(world, 1);
  assert.deepEqual([world.states(), listed(world)], [["unconfirmed"], []]);
});

test("a card that was cut is in the list once, with its own title, beside another card and an older run", async (context) => {
  const world = await started(context, 2);
  world.write("insert into card_run (id, card, project, bot, card_version, started_ms, state, ended_by, reason, ended_ms, after_change, step) select -1, card, project, bot, card_version, 1, 'failed', 'app', 'example', 2, 1, 0 from card_run where id = 1");
  world.write("update card set title = 'The other one' where id = 2");
  await crash(world, 1);
  assert.deepEqual(world.team().crashes.open().flatMap(({ turns }) => turns.map(({ run }) => [run?.id, run?.card.number, run?.title])), [[1, 1, "Example"]]);
});

test("a card that the board refuses for another reason stays in the list with the reason that the page knows", async (context) => {
  const world = await started(context);
  await crash(world, 1);
  const crashes = createCrashes({ store: world.team().crashes, runs: { start: () => assert.fail(), refusalOf: () => "another reason" }, boardRevision: () => "1", onChange: () => undefined, now: () => world.clock.now });
  assert.deepEqual(crashes.open().flatMap(({ turns }) => turns.map(({ stays }) => stays)), ["cardRefused"]);
});

test("a card that left Doing before the end of the turn waits for another card, and nothing starts it again", async (context) => {
  const world = await started(context, 2);
  world.gives("waiting", "its design", { waitsFor: 2 });
  world.ask(toTodo);
  await world.ends(reply("Later"), complete);
  assert.deepEqual([world.place(), world.rows("select id from card_run where card = 1")], ["todo", [[1]]]);
});
