import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createWake } from "../server/core/team/wake.ts";
import { runRules } from "../server/core/team/runs.ts";
import { newDelivery } from "../server/core/team/delivery.ts";
import { complete, deliveringWorld, failed, limited } from "./delivering-world.ts";

const second = 1000;
const minute = 60 * second;
const hour = 60 * minute;
const answer = { kind: "reply", text: "Done" } as const;
type World = Awaited<ReturnType<typeof deliveringWorld>>;
type Told = Parameters<World["tell"]>[1];

const sentTo = (world: World, bot: number) => world.terminals.sent.filter(({ to }) => to === world.terminalOf(bot)).length;
const isGoOn = (world: World) => /from="app">\nThe last turn ended/.test(world.terminals.sent.at(-1)?.text ?? "");
const openOf = (world: World, bot: number) => world.queue().view().bots.find((one) => one.bot === bot)?.deliveries ?? [];
const limitOf = (world: World, bot: number) => openOf(world, bot)[0]?.limit;

async function turn(world: World, bot: number, ...entries: readonly Told[]): Promise<void> {
  world.receives(bot);
  await world.look(bot);
  world.tell(bot, ...entries);
  world.status(bot, entries.includes(complete) ? "done" : "error");
  await world.look(bot);
  await world.advance(4 * second);
}

async function atLimit(context: TestContext, bots: readonly number[], limitIn: number | null, model: string | null = null) {
  const world = await deliveringWorld(context);
  const until = limitIn === null ? null : world.clock.now + limitIn;
  for (const bot of bots) {
    world.fromUser(`to ${bot}`, bot);
    await world.look(bot);
  }
  for (const bot of bots) await turn(world, bot, limited(until, model));
  return { world, until: until ?? 0 };
}

const advanceTo = (world: World, time: number) => world.advance(time - world.clock.now);

test("a bot at its limit waits for the hour and three minutes more, and goes on once", async (context) => {
  const { world, until } = await atLimit(context, [1], 3 * hour);
  assert.deepEqual(limitOf(world, 1), { of: "account", model: null, moment: "waits", untilMilliseconds: until, sinceMilliseconds: until - 3 * hour, triedAtMilliseconds: null });
  await advanceTo(world, until + 3 * minute - second);
  assert.equal(sentTo(world, 1), 1);
  assert.equal(limitOf(world, 1)?.moment, "soon");
  await world.advance(2 * second);
  assert.deepEqual([sentTo(world, 1), isGoOn(world)], [2, true]);
  assert.equal(limitOf(world, 1)?.moment, "trying");
  await turn(world, 1, answer, complete);
  await world.advance(hour);
  assert.deepEqual([world.states(), sentTo(world, 1), world.rows("select tries, limit_of from delivery")], [["finished"], 2, [[0, null]]]);
  assert.deepEqual(world.errors, []);
});

test("a turn that the agent goes on with by itself after the hour is only followed", async (context) => {
  const { world, until } = await atLimit(context, [1], hour);
  await advanceTo(world, until + 90 * second);
  world.status(1, "working");
  await world.look(1);
  await world.advance(10 * minute);
  world.tell(1, answer, complete);
  world.status(1, "done");
  await world.look(1);
  await world.advance(4 * second);
  assert.deepEqual([world.states(), sentTo(world, 1)], [["finished"], 1]);
});

test("a new refusal after the agent went on by itself brings the new hour", async (context) => {
  const { world, until } = await atLimit(context, [1], hour);
  await advanceTo(world, until + minute);
  world.tell(1, limited(until + 5 * hour));
  await world.look(1);
  await world.advance(10 * minute);
  assert.equal(sentTo(world, 1), 1);
  await advanceTo(world, until + 5 * hour + 4 * minute);
  assert.equal(sentTo(world, 1), 2);
});

test("a line that comes after the limit holds the try while the conversation changes", async (context) => {
  const { world, until } = await atLimit(context, [1], hour);
  await advanceTo(world, until + 2 * minute);
  world.tell(1, { kind: "step", title: "Read a file" });
  await world.look(1);
  await advanceTo(world, until + 4 * minute);
  assert.equal(sentTo(world, 1), 1);
  await world.advance(2 * minute);
  assert.equal(sentTo(world, 1), 2);
});

test("three bots at the limit wait once each and go on 20 s apart", async (context) => {
  const { world, until } = await atLimit(context, [1, 2, 3], hour);
  assert.deepEqual(world.queue().view().limits.map(({ agent, untilMilliseconds, hasEnded, bots }) => ({ agent, untilMilliseconds, hasEnded, bots })), [{ agent: "claude", untilMilliseconds: until, hasEnded: false, bots: [1, 2, 3] }]);
  await advanceTo(world, until + minute);
  assert.equal(world.queue().view().limits[0]?.hasEnded, true);
  await advanceTo(world, until + 3 * minute + second);
  assert.equal(world.terminals.sent.length, 4);
  await world.advance(20 * second);
  assert.equal(world.terminals.sent.length, 5);
  await world.advance(20 * second);
  assert.deepEqual([1, 2, 3].map((bot) => sentTo(world, bot)), [2, 2, 2]);
  await world.advance(minute);
  assert.equal(world.terminals.sent.length, 6);
});

test("after the hour, the answer of one bot doesn't make another skip the three minutes", async (context) => {
  const { world, until } = await atLimit(context, [1, 2], hour);
  await advanceTo(world, until + minute);
  world.tell(1, answer, complete);
  world.status(1, "done");
  await world.look(1);
  await world.advance(30 * second);
  assert.deepEqual([world.states(), sentTo(world, 2)], [["finished", "arrived"], 1]);
  await advanceTo(world, until + 3 * minute + second);
  assert.equal(sentTo(world, 2), 2);
});

test("the end of a message sent before the limit doesn't prove that the limit is over", async (context) => {
  const world = await deliveringWorld(context);
  const until = world.clock.now + hour;
  world.fromUser("one", 1);
  world.fromUser("two", 2);
  await world.look(1, 2);
  world.receives(2);
  await world.look(2);
  await world.advance(minute);
  await turn(world, 1, limited(until));
  world.tell(2, answer, complete);
  world.status(2, "done");
  await world.look(2);
  await world.advance(minute);
  assert.deepEqual([world.states(), sentTo(world, 1), limitOf(world, 1)?.moment], [["arrived", "finished"], 1, "waits"]);
});

test("a server that starts again during the wait goes on once, three minutes after it came back", async (context) => {
  const { world, until } = await atLimit(context, [1], hour);
  await world.stop();
  world.clock.now = until + 30 * minute;
  world.awake.since = world.clock.now;
  await world.start();
  await world.lookAtAll();
  await world.advance(3 * minute - second);
  assert.equal(sentTo(world, 1), 1);
  await world.advance(2 * second);
  assert.equal(sentTo(world, 1), 2);
  await turn(world, 1, answer, complete);
  await world.advance(hour);
  assert.deepEqual([world.states(), sentTo(world, 1)], [["finished"], 2]);
});

test("a message of the user during the wait goes out once, after the turn that waited", async (context) => {
  const { world, until } = await atLimit(context, [1], hour);
  world.fromUser("later", 1);
  world.queue().changed();
  await advanceTo(world, until + 3 * minute + second);
  assert.deepEqual([world.states(), sentTo(world, 1)], [["sending", "waiting"], 2]);
  await turn(world, 1, answer, complete);
  await world.advance(minute);
  assert.match(world.terminals.sent.at(-1)?.text ?? "", /later/);
  await turn(world, 1, answer, complete);
  await world.advance(hour);
  assert.deepEqual([world.states(), sentTo(world, 1)], [["finished", "finished"], 3]);
});

test("a new message to a bot of the same agent waits for the account, and one of another agent's model doesn't", async (context) => {
  const { world, until } = await atLimit(context, [1], hour);
  world.fromUser("new", 2);
  world.fromUser("new", 3);
  await world.look(2, 3);
  assert.deepEqual([sentTo(world, 2), openOf(world, 2)[0]?.waitsBecause, openOf(world, 2)[0]?.waysOut], [0, { kind: "limit", untilMilliseconds: until, nextAtMilliseconds: until + 3 * minute }, ["tryNow", "cancel"]]);
  await advanceTo(world, until + minute);
  assert.deepEqual([sentTo(world, 2) + sentTo(world, 3), world.queue().view().limits[0]?.hasEnded], [0, true]);
  await advanceTo(world, until + 3 * minute + second);
  assert.equal(sentTo(world, 1) + sentTo(world, 2) + sentTo(world, 3), 2);
  await world.advance(20 * second);
  await world.advance(20 * second);
  assert.deepEqual([1, 2, 3].map((bot) => sentTo(world, bot)), [2, 1, 1]);

  const other = await atLimit(context, [1], hour, "Opus");
  other.world.fromUser("new", 2);
  await other.world.look(2);
  assert.equal(sentTo(other.world, 2), 1);
  assert.deepEqual([limitOf(other.world, 1)?.model, other.world.queue().view().limits], ["Opus", []]);
});

test("a try now moves only its bot, and when it works the others follow 20 s apart", async (context) => {
  const { world } = await atLimit(context, [1, 2, 3], 3 * hour);
  assert.equal(world.queue().tryNow(1), true);
  await world.settle();
  assert.deepEqual([1, 2, 3].map((bot) => sentTo(world, bot)), [2, 1, 1]);
  await turn(world, 1, answer, complete);
  await world.advance(20 * second);
  assert.deepEqual([sentTo(world, 2), sentTo(world, 3)], [2, 1]);
  await world.advance(20 * second);
  assert.deepEqual([sentTo(world, 2), sentTo(world, 3)], [2, 2]);
});

test("a try now that is refused brings the new hour for all, and nobody else moved", async (context) => {
  const { world, until } = await atLimit(context, [1, 2], hour);
  world.queue().tryNow(1);
  await world.settle();
  const triedAt = world.clock.now;
  await turn(world, 1, limited(until + 2 * hour));
  assert.deepEqual([limitOf(world, 1)?.untilMilliseconds, limitOf(world, 1)?.triedAtMilliseconds, limitOf(world, 2)?.untilMilliseconds], [until + 2 * hour, triedAt, until + 2 * hour]);
  await advanceTo(world, until + 10 * minute);
  assert.deepEqual([sentTo(world, 1), sentTo(world, 2)], [2, 1]);
  await advanceTo(world, until + 2 * hour + 4 * minute);
  assert.deepEqual([sentTo(world, 1), sentTo(world, 2)], [3, 2]);
});

test("the hour that another bot gave still counts after it passed", async (context) => {
  const { world } = await atLimit(context, [1], null);
  const until = world.clock.now + hour;
  world.fromUser("two", 2);
  await world.look(2);
  await turn(world, 2, limited(until));
  await advanceTo(world, until + minute);
  await world.look(1);
  assert.equal(sentTo(world, 1), 1);
  await advanceTo(world, until + 4 * minute);
  assert.equal(sentTo(world, 1), 2);
});

test("an answer after the hour that another bot gave doesn't take the three minutes away", async (context) => {
  const { world } = await atLimit(context, [1], null);
  const until = world.clock.now + hour;
  world.fromUser("two", 2);
  await world.look(2);
  await turn(world, 2, limited(until));
  await advanceTo(world, until + minute);
  world.tell(2, answer, complete);
  world.status(2, "done");
  await world.look(2);
  await world.advance(minute);
  assert.deepEqual([world.states(), sentTo(world, 1)], [["arrived", "finished"], 1]);
  await advanceTo(world, until + 4 * minute);
  assert.equal(sentTo(world, 1), 2);
});

test("a message written just after the hour waits for the three minutes too", async (context) => {
  const { world, until } = await atLimit(context, [1], hour);
  await advanceTo(world, until + minute);
  world.fromUser("new", 2);
  await world.look(2);
  assert.equal(sentTo(world, 2), 0);
  await advanceTo(world, until + 3 * minute + 30 * second);
  assert.equal(sentTo(world, 2), 1);
});

test("a limit that comes after another one ended holds the bots again", async (context) => {
  const { world } = await atLimit(context, [1], hour);
  world.queue().tryNow(1);
  await world.settle();
  await turn(world, 1, answer, complete);
  await world.advance(minute);
  world.fromUser("again", 1);
  await world.look(1);
  await turn(world, 1, limited(world.clock.now + 5 * hour));
  world.fromUser("new", 2);
  await world.look(2);
  await world.advance(10 * minute);
  assert.equal(sentTo(world, 2), 0);
});

test("an old refusal that is read after the limit ended holds nobody", async (context) => {
  const world = await deliveringWorld(context);
  const until = world.clock.now + 5 * hour;
  world.fromUser("one", 1);
  world.fromUser("two", 2);
  await world.look(1, 2);
  world.receives(2);
  await world.look(2);
  world.tell(2, limited(until));
  await turn(world, 1, limited(until));
  world.queue().tryNow(1);
  await world.settle();
  await turn(world, 1, answer, complete);
  world.status(2, "error");
  await world.look(2);
  await world.advance(30 * second);
  world.fromUser("three", 3);
  await world.look(3);
  assert.deepEqual([sentTo(world, 2), sentTo(world, 3)], [2, 1]);
});

test("a send that the terminal refused isn't a click, so the limit still holds the message", async (context) => {
  const { world, until } = await atLimit(context, [1], hour);
  world.fromUser("new", 2);
  world.write(`update delivery set reason = 'the agent wasn''t idle', next_ms = ${world.clock.now + 5 * second} where bot = 2`);
  await world.look(2);
  await world.advance(minute);
  assert.equal(sentTo(world, 2), 0);
  await advanceTo(world, until + 4 * minute);
  assert.equal(sentTo(world, 2), 1);
});

test("a try after the hour that the terminal refuses takes its turn again, and a click before it stays asked for", async (context) => {
  const { world, until } = await atLimit(context, [1], 2 * minute);
  world.terminals.onSend = async () => ({ kind: "refused", reason: "notIdle" });
  world.queue().tryNow(1);
  await world.settle();
  await world.advance(6 * second);
  assert.equal(sentTo(world, 1), 3);
  await advanceTo(world, until + 4 * minute);
  assert.deepEqual(world.rows("select limit_next from delivery"), [["hour"]]);
});

test("a clock that goes back doesn't hold the bots", async (context) => {
  const { world, until } = await atLimit(context, [1, 2], hour);
  await advanceTo(world, until + 3 * minute);
  world.write(`update agent_limit set woke_ms = ${world.clock.now + hour}`);
  await world.advance(30 * second);
  assert.equal(world.terminals.sent.length, 4);
});

test("the page shows no hour for a limit that ended before it, and no wait while the agent works", async (context) => {
  const { world } = await atLimit(context, [1, 2], hour);
  world.status(2, "working");
  assert.equal(limitOf(world, 2), undefined);
  world.status(2, "error");
  world.queue().tryNow(1);
  await world.settle();
  await turn(world, 1, answer, complete);
  const [limit] = world.queue().view().limits;
  assert.deepEqual([limit?.untilMilliseconds, limit?.hasEnded, limitOf(world, 2)?.moment, limitOf(world, 2)?.untilMilliseconds], [null, true, "soon", null]);
});

test("a waiting message can be tried now only while the limit is what holds it", async (context) => {
  const { world } = await atLimit(context, [1], hour);
  world.fromUser("older", 2);
  world.fromUser("newer", 2);
  await world.look(2);
  assert.equal(world.queue().tryNow(3), true);
  await world.settle();
  assert.match(world.terminals.sent.at(-1)?.text ?? "", /newer/);
  world.queue().pause();
  assert.equal(world.queue().tryNow(2), false);
});

test("without an hour the tries go on as before, and all bots follow the first that works", async (context) => {
  const { world } = await atLimit(context, [1, 2], null);
  const [limit] = world.queue().view().limits;
  assert.deepEqual([limit?.untilMilliseconds, limit?.hasEnded, limit?.bots], [null, false, [1, 2]]);
  assert.ok((limit?.nextTryAtMilliseconds ?? 0) > world.clock.now);
  world.fromUser("new", 3);
  await world.look(3);
  assert.equal(sentTo(world, 3), 1);
  await world.advance(minute);
  assert.deepEqual([sentTo(world, 1), sentTo(world, 2)], [2, 1]);
  assert.deepEqual(world.queue().view().limits[0]?.bots, [1, 2]);
  await turn(world, 1, answer, complete);
  await world.advance(20 * second);
  assert.equal(sentTo(world, 2), 2);
  await turn(world, 2, answer, complete);
  assert.deepEqual(world.queue().view().limits, []);
});

test("the question about the limit doesn't hide the hour, nothing is typed over it, and another question changes nothing", async (context) => {
  const world = await deliveringWorld(context);
  const until = world.clock.now + 72 * hour;
  world.fromUser("one", 1);
  world.fromUser("two", 2);
  await world.look(1, 2);
  for (const [bot, entry] of [[1, limited(until)], [2, failed(true)]] as const) {
    world.receives(bot);
    await world.look(bot);
    world.tell(bot, entry);
    world.status(bot, "blocked");
    await world.look(bot);
  }
  await world.advance(4 * second);
  assert.deepEqual([limitOf(world, 1)?.untilMilliseconds, openOf(world, 2)[0]?.nextTryAtMilliseconds], [until, null]);
  await advanceTo(world, until + hour);
  assert.equal(world.terminals.sent.length, 2);
});

test("a cancelled wait is never sent again by itself, says when, and leaves the other bots waiting", async (context) => {
  const { world, until } = await atLimit(context, [1, 2], hour);
  const cancelledAt = world.clock.now;
  assert.equal(world.queue().giveUp(1), true);
  const mark = String(world.rows("select text from mark where delivery = 1").flat()[0]);
  assert.equal(world.team().queue.sentWith(1, [mark])[0]?.waitCancelledAtMilliseconds, cancelledAt);
  assert.deepEqual(world.states(), ["failed", "arrived"]);
  await advanceTo(world, until + hour);
  assert.deepEqual([sentTo(world, 1), sentTo(world, 2)], [1, 2]);
});

test("a run whose wait was cancelled ends as interrupted, and one that failed three times as failed", () => {
  const delivery = { ...newDelivery(1, { kind: "app" }), state: "failed", reason: { kind: "gaveUp", detail: null } } as const;
  const limit = { of: "account", model: null, untilMilliseconds: 9, sinceMilliseconds: 1, refusedAtMilliseconds: 1, next: "hour", question: null } as const;
  assert.equal(runRules.endAfter({ delivery: { ...delivery, limit } })?.state, "interrupted");
  assert.equal(runRules.endAfter({ delivery })?.state, "failed");
  assert.equal(runRules.endAfter({ delivery: { ...delivery, limit, reason: { kind: "terminalEnded", detail: null } } })?.state, "failed");
});

test("a computer that slept is seen by the tick and by who asks, and only once", () => {
  const clock = { now: 0 };
  const timers: (() => void)[] = [];
  let wakes = 0;
  const wake = createWake({ now: () => clock.now, after: (_milliseconds, run) => (timers.push(run), () => undefined), onWake: () => void (wakes += 1), onError: () => assert.fail() });
  wake.start();
  const tick = (at: number) => {
    clock.now = at;
    timers.shift()?.();
  };
  tick(10 * second);
  tick(70 * second);
  assert.deepEqual([wake.since(), wakes], [0, 0]);
  tick(hour);
  assert.deepEqual([wake.since(), wakes], [hour, 1]);
  clock.now = 2 * hour;
  assert.deepEqual([wake.since(), wakes], [2 * hour, 2]);
  tick(2 * hour + second);
  assert.equal(wakes, 2);
});

test("a wake that fails is told once and tried again at each tick, whoever saw it", () => {
  for (const seenBy of ["tick", "who asks"]) {
    const clock = { now: 0 };
    const timers: (() => void)[] = [];
    const errors: unknown[] = [];
    const calls = { wakes: 0, fails: true };
    const wake = createWake({
      now: () => clock.now,
      after: (_milliseconds, run) => (timers.push(run), () => undefined),
      onWake: () => {
        calls.wakes += 1;
        if (calls.fails) throw new Error("no such table: bot");
      },
      onError: (error) => void errors.push(error),
    });
    wake.start();
    const tick = (at: number) => {
      clock.now = at;
      timers.shift()?.();
    };
    clock.now = hour;
    if (seenBy === "who asks") assert.equal(wake.since(), hour);
    tick(hour);
    tick(hour + 10 * second);
    assert.equal(errors.length, 1, seenBy);
    const before = calls.wakes;
    calls.fails = false;
    tick(hour + 20 * second);
    tick(hour + 30 * second);
    assert.deepEqual([calls.wakes - before, wake.since()], [1, hour], seenBy);
  }
});

test("a clock that goes back leaves no start in the future", () => {
  const clock = { now: hour };
  const wake = createWake({ now: () => clock.now, after: () => () => undefined, onWake: () => undefined, onError: () => assert.fail() });
  clock.now = minute;
  assert.equal(wake.since(), minute);
});
