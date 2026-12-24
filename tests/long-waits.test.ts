import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { Delivery } from "../server/core/ports/deliveries.ts";
import { newDelivery } from "../server/core/team/delivery.ts";
import { textOfLongWait, whyStuck } from "../server/core/team/long-waits.ts";
import type { Obstacle } from "../server/core/team/obstacles.ts";
import { complete, deliveringWorld, failed } from "./delivering-world.ts";

const minute = 60_000;
const hour = 60 * minute;
const [ant, bay, cod] = [1, 2, 3];

const delivery = (changes: Partial<Delivery>): Delivery => ({ ...newDelivery(1, { kind: "user" }), ...changes });

async function worldWith(context: TestContext) {
  const world = await deliveringWorld(context);
  const notices = () => world.rows("select delivery.bot, message.text, delivery.state from message join delivery on delivery.message = message.id where message.author = 'app' order by message.id") as readonly (readonly [number, string, string])[];
  const since = () => world.rows("select stuck_ms from delivery join message on message.id = delivery.message where message.author <> 'app' order by delivery.id").flat();
  const hold = (bot: number) => world.typed.add(world.terminalOf(bot));
  const free = async (bot: number) => {
    world.typed.delete(world.terminalOf(bot));
    await world.look(bot);
  };
  world.followWaits();
  return { ...world, notices, since, hold, free };
}

test("only a wait that doesn't end by itself is stuck", () => {
  const [working, done, asking] = [{ status: "working" }, { status: "done" }, { status: "blocked" }] as const;
  const arrived = delivery({ state: "arrived" });
  const retrying = delivery({ state: "arrived", retries: { tries: 1, nextAtMilliseconds: 5, permanentFailures: 0, unknownSinceMilliseconds: null } });
  const isStuck = (obstacle: Obstacle | null, open: Delivery | null = null, seen: Parameters<typeof whyStuck>[2] = done) => whyStuck(obstacle, { open }, seen) !== null;
  const normal: readonly Obstacle[] = [{ kind: "paused" }, { kind: "botOff" }, { kind: "working" }, { kind: "limitOfPair", untilMilliseconds: 1 }, { kind: "waitsTurn", for: 1, untilMilliseconds: null }];
  const others: readonly Obstacle[] = [{ kind: "botStarting" }, { kind: "questionOpen" }, { kind: "unknownStatus" }, { kind: "twoFailedTurns" }, { kind: "boxMayHaveText", because: "stopped" }, { kind: "terminal", because: "programNotRunning" }, { kind: "tooEarly", untilMilliseconds: 1 }, { kind: "pairHeld", sinceMilliseconds: 1 }];
  assert.deepEqual(normal.filter((obstacle) => isStuck(obstacle)), []);
  assert.deepEqual(others.filter((obstacle) => !isStuck(obstacle)), []);
  assert.equal(isStuck(null), true);
  const inTurn = { kind: "inAnotherTurn" } as const;
  assert.deepEqual([isStuck(inTurn, arrived, working), isStuck(inTurn, retrying), isStuck(inTurn, arrived), isStuck(inTurn, arrived, asking), isStuck(inTurn, delivery({ state: "unconfirmed" }), working)], [false, false, true, true, true]);
  assert.match(whyStuck(inTurn, { open: arrived }, asking)?.why ?? "", /question open/);
  assert.match(whyStuck(inTurn, { open: delivery({ state: "unconfirmed" }) }, done)?.why ?? "", /in doubt/);
});

test("the text says why, since when and what to do", () => {
  const sinceMilliseconds = new Date(2026, 0, 2, 3, 4).getTime();
  const text = textOfLongWait({ messages: [7], to: "bay", why: "it is starting", sinceMilliseconds });
  assert.equal(text, "Your message 7 to bay is still in the queue, stopped since 2026-01-02 03:04. Reason: it is starting. The app sends it by itself when it can, so don't write it again. If you can, go on with something else.");
  assert.match(textOfLongWait({ messages: [7, 9, 10], to: "bay", why: "x", sinceMilliseconds }), /^Your message 7 to bay and 2 more are still .* sends them by itself/);
});

test("after 15 minutes each author gets one notice for all its messages, and the user none", async (context) => {
  const world = await worldWith(context);
  world.hold(bay);
  world.fromBot(ant, bay, "one");
  world.fromBot(ant, bay, "two");
  world.fromBot(cod, bay, "three");
  world.fromUser("four", bay);
  await world.look(bay);
  await world.advance(15 * minute);
  assert.deepEqual(world.notices(), []);
  await world.advance(minute);
  assert.deepEqual(world.notices().map(([bot]) => bot), [ant, cod]);
  assert.match(world.notices()[0]?.[1] ?? "", /^Your message 1 to bay and 1 more are .* its message box may have text/);
  assert.deepEqual(world.terminals.sent.map(({ to }) => to), [world.terminalOf(ant), world.terminalOf(cod)]);
  assert.equal(world.since().every((value) => typeof value === "number"), true);
  world.fromBot(ant, bay, "five");
  await world.advance(hour);
  assert.equal(world.notices().length, 2);
});

test("a normal wait counts nothing, and starts the count again", async (context) => {
  const world = await worldWith(context);
  world.status(bay, "working");
  world.fromBot(ant, bay);
  await world.look(bay);
  await world.advance(2 * hour);
  assert.deepEqual([world.notices(), world.since()], [[], [null]]);
  world.hold(bay);
  world.status(bay, "done");
  await world.advance(10 * minute);
  assert.notEqual(world.since()[0], null);
  world.queue().pause();
  await world.advance(hour);
  assert.deepEqual([world.notices(), world.since()], [[], [null]]);
  world.queue().goOn();
  await world.advance(15 * minute);
  assert.deepEqual(world.notices(), []);
  await world.advance(minute);
  assert.equal(world.notices().length, 1);
});

test("from one stuck reason to another the count goes on, and the notice has the last reason", async (context) => {
  const world = await worldWith(context);
  world.status(bay, "blocked");
  world.fromBot(ant, bay);
  await world.advance(10 * minute);
  world.status(bay, "done");
  world.hold(bay);
  await world.advance(6 * minute);
  assert.equal(world.notices().length, 1);
  assert.match(world.notices()[0]?.[1] ?? "", /message box may have text/);
});

test("with a loop that never comes back the notice still goes out", async (context) => {
  const world = await worldWith(context);
  const { look } = world.loop();
  context.mock.method(world.terminals, "read", (address: { readonly terminal: string }) => (address.terminal === world.terminalOf(bay) ? new Promise<never>(() => undefined) : Promise.resolve(world.terminals.live().find(({ session }) => session.address.terminal === address.terminal) ?? null)));
  world.fromBot(ant, bay);
  look(bay);
  await world.advance(16 * minute);
  assert.match(world.notices()[0]?.[1] ?? "", /the app sees nothing that holds it/);
  assert.deepEqual(world.terminals.sent.map(({ to }) => to), [world.terminalOf(ant)]);
});

test("a message that the terminal keeps refusing is stuck, and so is the one behind it", async (context) => {
  const world = await worldWith(context);
  world.terminals.onSend = async ({ to }) => (to === world.terminalOf(bay) ? { kind: "refused", reason: "notIdle" } : { kind: "started" });
  world.clock.now += 2000;
  world.fromUser("first", bay);
  world.fromBot(ant, bay);
  await world.look(bay);
  await world.advance(16 * minute);
  assert.match(world.notices()[0]?.[1] ?? "", /refuses the message/);
});

test("a restart keeps the count, never repeats a notice, and tells nobody at the first look", async (context) => {
  const world = await worldWith(context);
  world.hold(bay);
  world.fromBot(ant, bay);
  await world.advance(10 * minute);
  await world.stop();
  world.clock.now += hour;
  await world.start();
  world.followWaits();
  await world.advance(minute);
  assert.deepEqual(world.notices(), []);
  await world.advance(minute);
  assert.equal(world.notices().length, 1);
  await world.stop();
  await world.start();
  world.followWaits();
  await world.advance(hour);
  assert.equal(world.notices().length, 1);
});

test("without hc nothing is counted or told, and after a sleep the first look tells nobody", async (context) => {
  const world = await worldWith(context);
  world.link.isConnected = false;
  world.hold(bay);
  world.fromBot(ant, bay);
  await world.advance(hour);
  assert.deepEqual([world.notices(), world.since()], [[], [null]]);
  world.link.isConnected = true;
  await world.advance(2 * minute);
  world.clock.now += 8 * hour;
  await world.advance(0);
  assert.deepEqual(world.notices(), []);
  await world.advance(minute);
  assert.equal(world.notices().length, 1);
});

test("a notice that waits is cancelled when all its messages left the queue, and it makes no other notice", async (context) => {
  const world = await worldWith(context);
  world.hold(ant);
  world.hold(bay);
  world.fromBot(ant, bay, "one");
  world.fromBot(ant, bay, "two");
  await world.advance(2 * hour);
  assert.deepEqual(world.notices().map(([bot, , state]) => [bot, state]), [[ant, "waiting"]]);
  assert.equal(world.queue().cancel(1), true);
  await world.settle();
  assert.equal(world.notices()[0]?.[2], "waiting");
  await world.free(bay);
  assert.equal(world.notices()[0]?.[2], "waiting");
  world.receives(bay);
  world.tell(bay, complete);
  await world.look(bay);
  assert.equal(world.notices()[0]?.[2], "cancelled");
  assert.deepEqual([world.since(), world.reasons()[2]], [[null, null], "the message that it told about left the queue"]);
});

test("a message behind another try after an error of the model waits normally, and an error in one bot doesn't stop the others", async (context) => {
  const world = await worldWith(context);
  world.fromUser("one", bay);
  await world.look(bay);
  world.receives(bay);
  world.tell(bay, failed(true));
  world.status(bay, "error");
  world.fromBot(ant, bay, "two");
  await world.look(bay);
  await world.advance(65_000);
  world.receives(bay);
  world.tell(bay, failed(true));
  world.status(bay, "error");
  await world.look(bay);
  await world.advance(3 * minute);
  assert.deepEqual([world.states()[0], world.since()[1]], ["arrived", null]);
  world.hold(cod);
  world.fromBot(ant, cod, "three");
  const line = world.team().queue.line;
  context.mock.method(world.team().queue, "line", (bot: number, now: number) => (bot === bay ? assert.fail("SECRET") : line(bot, now)));
  await world.advance(17 * minute);
  assert.match(world.notices()[0]?.[1] ?? "", /to cod is/);
  assert.ok(world.errors.length > 0);
});

test("a call of a room, and a bot that was removed, get no notice", async (context) => {
  const world = await worldWith(context);
  world.hold(bay);
  world.team().rooms.createRoom({ project: 1, name: "plans", members: [ant, bay] }, 1);
  world.write("insert into message (project, author, author_bot, text, created_ms, room, depth) values (1, 'bot', 1, '@bay', 1, 1, 0); insert into mention (message, bot, position, kind, waits) values (1, 2, 0, 'call', 1); insert into delivery (message, project, bot, room) values (1, 1, 2, 1)");
  world.fromBot(cod, bay);
  world.write("update bot set removed_ms = 1 where id = 3");
  await world.advance(hour);
  assert.deepEqual([world.notices(), world.errors, world.since()[0]], [[], [], null]);
  assert.notEqual(world.since()[1], null);
});
