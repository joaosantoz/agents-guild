import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { reasonTexts } from "../server/core/ports/deliveries.ts";
import { deliveringWorld, failed, interrupted, limited } from "./delivering-world.ts";

const second = 1000;
const minute = 60 * second;

type World = Awaited<ReturnType<typeof deliveringWorld>>;

async function arrived(context: TestContext): Promise<World> {
  const world = await deliveringWorld(context, ["ant"]);
  world.fromUser("one", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  assert.deepEqual(world.states(), ["arrived"]);
  return world;
}

// The text to go on after a failed turn has no proof, so its try is in doubt.
async function tryInDoubt(world: World, end = failed(true), wait = 100 * second): Promise<void> {
  world.tell(1, end);
  world.status(1, "error");
  world.terminals.onSend = async () => ({ kind: "unconfirmed" });
  await world.look(1);
  await world.advance(wait);
  world.terminals.onSend = async () => ({ kind: "started" });
}

async function openAgain(world: World): Promise<void> {
  world.terminals.finish(world.terminalOf(1), { reason: "killed", exitCode: null });
  world.write(`update session set ended_ms = ${world.clock.now} where bot = 1 and ended_ms is null`);
  world.openBot(1);
  await world.look(1);
}

const sessionOf = (world: World, delivery: number) => world.rows(`select session from delivery where id = ${delivery}`).flat()[0];

test("the page is told when a message arrives", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.fromUser("one", 1);
  await world.look(1);
  world.receives(1);
  const before = world.changes();
  await world.look(1);
  assert.deepEqual([world.states(), world.changes() > before], [["arrived"], true]);
});

test("the conversation where a message arrived becomes the one of the session", async (context) => {
  const world = await deliveringWorld(context, ["ant"]);
  world.write("update session set conversation = 'before a clear' where bot = 1");
  world.clock.now += second;
  world.fromUser("one", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  assert.deepEqual(world.rows("select conversation from session where bot = 1"), [[`talk of ${world.placeOf(1)}`]]);
});

test("a turn is stopped by the user when its interruption comes right after the Stop, also when the status of the terminal changed long before", async (context) => {
  const world = await arrived(context);
  world.status(1, "idle");
  world.clock.now += minute;
  world.team().turnStops.save({ bot: 1, session: 1, askedAtMilliseconds: world.clock.now });
  world.clock.now += second;
  world.tell(1, interrupted);
  await world.look(1);
  await world.advance(3 * second);
  assert.deepEqual([world.states(), world.reasons()], [["interrupted"], [reasonTexts.stoppedByUser]]);
});

test("a failure right after a Stop doesn't make a later interruption one of the Stop", async (context) => {
  const world = await arrived(context);
  world.team().turnStops.save({ bot: 1, session: 1, askedAtMilliseconds: world.clock.now });
  world.clock.now += second;
  world.tell(1, failed(true));
  world.clock.now += 5 * minute;
  world.tell(1, interrupted);
  world.status(1, "idle");
  await world.look(1);
  await world.advance(3 * second);
  assert.deepEqual([world.states(), world.reasons()], [["interrupted"], [reasonTexts.stopped]]);
});

test("a try that was asked for again waits for the turn that is open in the next terminal", async (context) => {
  const world = await arrived(context);
  await tryInDoubt(world);
  await openAgain(world);
  world.fromUser("another", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  assert.deepEqual(world.states(), ["unconfirmed", "arrived"]);
  assert.equal(await world.queue().sendAgain(1), "called");
  world.status(1, "idle");
  await world.look(1);
  assert.deepEqual([sessionOf(world, 1), sessionOf(world, 2), world.errors], [1, 2, []]);
});

test("two tries that were asked for again don't wait for each other", async (context) => {
  const world = await arrived(context);
  await tryInDoubt(world);
  await openAgain(world);
  world.fromUser("another", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  await tryInDoubt(world);
  assert.deepEqual(world.states(), ["unconfirmed", "unconfirmed"]);
  world.queue().pause();
  assert.deepEqual([await world.queue().sendAgain(1), await world.queue().sendAgain(2)], ["called", "called"]);
  await openAgain(world);
  await world.advance(5 * second);
  assert.equal(sessionOf(world, 1), 3);
});

test("a try that was asked for again after a limit doesn't wait for itself", async (context) => {
  const world = await arrived(context);
  await tryInDoubt(world, limited(world.clock.now + minute), 10 * minute);
  assert.deepEqual(world.states(), ["unconfirmed"]);
  world.queue().pause();
  assert.equal(await world.queue().sendAgain(1), "called");
  await openAgain(world);
  await world.advance(5 * second);
  assert.equal(sessionOf(world, 1), 2);
});

test("a try that was asked for again goes back to doubt when the conversation lost the message", async (context) => {
  const world = await arrived(context);
  await tryInDoubt(world);
  world.queue().pause();
  assert.equal(await world.queue().sendAgain(1), "called");
  world.talk(1).length = 0;
  await openAgain(world);
  assert.deepEqual([world.states(), world.errors], [["unconfirmed"], []]);
});
