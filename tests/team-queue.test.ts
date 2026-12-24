import assert from "node:assert/strict";
import test from "node:test";
import { createMessages } from "../server/core/messages/messages.ts";
import { parseAddress } from "../server/core/ports/address.ts";
import { whyEachWaits } from "../server/core/team/queue.ts";
import { waitText } from "../server/core/team/wait-text.ts";
import { complete, deliveringWorld } from "./delivering-world.ts";

type World = Awaited<ReturnType<typeof deliveringWorld>>;
const second = 1000;
const minute = 60 * second;

const viewOf = (world: World, bot = 1) => world.queue().view().bots.find((queue) => queue.bot === bot) ?? assert.fail(`the bot ${bot} has nothing open`);
const boxOf = (world: World) => viewOf(world).box ?? assert.fail("the box isn't held");
const reasonsOf = (world: World, bot = 1) => viewOf(world, bot).deliveries.map(({ waitsBecause }) => waitsBecause?.kind ?? null);
const write = (world: World, text: string, ...to: readonly number[]) => {
  const written = world.queue().write({ project: 1, to, text });
  return written.kind === "saved" ? written.message : assert.fail(written.kind);
};
const inRoom = `insert into room (project, name, created_ms) values (1, 'plans', 1); insert into member (room, project, bot, position, joined_after, seen) values (1, 1, 1, 1, 0, 0);
  insert into message (project, author, text, created_ms, room) values (1, 'user', 'in the room', 1, 1); insert into mention (message, bot, position, kind, waits) values (1, 1, 0, 'call', 1); insert into delivery (message, project, bot, room) values (1, 1, 1, 1)`;

test("a message that is written goes out at once, and the view follows it until its turn ends", async (context) => {
  const world = await deliveringWorld(context);
  write(world, "hello", 1);
  assert.deepEqual(viewOf(world).deliveries.map(({ text, state, author }) => [text, state, author]), [["hello", "waiting", { kind: "user" }]]);
  await world.settle();
  assert.deepEqual([world.terminals.sent.length, viewOf(world).deliveries[0]?.state], [1, "sending"]);
  world.receives(1);
  await world.advance(second);
  assert.equal(viewOf(world).deliveries[0]?.state, "arrived");
  world.tell(1, complete);
  world.status(1, "done");
  world.queue().terminalsChanged();
  await world.settle();
  await world.advance(5 * second);
  assert.deepEqual([world.states(), world.queue().view().bots], [["finished"], []]);
});

test("the reason on the page is the one that stops the claim, for each state of the bot", async (context) => {
  const situations: Readonly<Record<string, (world: World) => void>> = {
    paused: (world) => world.queue().pause(),
    botOff: (world) => world.write("update bot set is_on = 0"),
    botStarting: (world) => world.write("update session set address = null, terminal_created_ms = null"),
    boxMayHaveText: (world) => void world.typed.add("t1"),
    working: (world) => world.status(1, "working"),
    questionOpen: (world) => world.status(1, "blocked"),
    unknownStatus: (world) => world.status(1, "unknown"),
    terminal: (world) => void world.terminals.change("t1", { labels: {} }),
  };
  await Promise.all(Object.entries(situations).map(async ([reason, arrange]) => {
    const world = await deliveringWorld(context, ["ana"]);
    arrange(world);
    write(world, "hello", 1);
    await world.settle();
    assert.deepEqual([reasonsOf(world), world.terminals.sent.length, world.states()], [[reason], 0, ["waiting"]], reason);
  }));
});

test("the messages behind the first one say that others go first, the ones of the user before the ones of bots", async (context) => {
  const world = await deliveringWorld(context);
  world.queue().pause();
  world.fromBot(2, 1, "from bia");
  write(world, "one", 1);
  write(world, "two", 1);
  const line = world.team().queue.line(1, world.clock.now);
  const why = whyEachWaits({ ...line, isPaused: false }, { isReady: true, hasTypedText: false, terminal: null, status: "idle" }, world.clock.now);
  assert.deepEqual(line.waiting.map((delivery) => why(delivery)?.kind ?? null), ["inLine", null, "inLine"]);
  assert.deepEqual(viewOf(world).deliveries.map(({ text, author }) => [text, author]), [["one", { kind: "user" }], ["two", { kind: "user" }], ["from bia", { kind: "bot", name: "bia" }]]);
});

test("the view has at most 20 messages of a bot, the open one first, and the count of all that wait", async (context) => {
  const world = await deliveringWorld(context, ["ana"]);
  Array.from({ length: 25 }, (_, index) => write(world, `${index} ${"x".repeat(400)}`, 1));
  await world.settle();
  const { waiting, deliveries } = viewOf(world);
  assert.deepEqual([waiting, deliveries.length, deliveries[0]?.state, deliveries[1]?.text.length], [24, 20, "sending", 300]);
});

test("a call of a room waits with its reason, isn't claimed, and lets the direct messages pass", async (context) => {
  const world = await deliveringWorld(context, ["ana"], { deliversRooms: false });
  world.write(inRoom);
  await world.look(1);
  assert.deepEqual([world.states(), reasonsOf(world), viewOf(world).deliveries[0]?.roomName], [["waiting"], ["roomsWithoutAnswers"], "plans"]);
  write(world, "direct", 1);
  await world.settle();
  assert.deepEqual([world.states(), world.terminals.sent.length], [["waiting", "sending"], 1]);
  assert.match(world.terminals.sent[0]?.text ?? "", /direct/);
});

test("the same request saves one message, and another content or receiver is refused", async (context) => {
  const world = await deliveringWorld(context);
  world.queue().pause();
  const request = "00000000-0000-4000-8000-000000000001";
  const message = { request, project: 1, to: [1, 2], text: "half \ud83d" };
  const first = world.queue().write(message);
  assert.deepEqual(world.queue().write({ ...message, to: [2, 1, 1] }), first);
  world.write("update delivery set state = 'cancelled', ended_ms = 1");
  assert.deepEqual(world.queue().write(message), first);
  assert.deepEqual([{ text: "other" }, { to: [1] }, { to: [1, 3] }].map((change) => world.queue().write({ ...message, ...change }).kind), ["requestReused", "requestReused", "requestReused"]);
  world.write("insert into room (project, name, created_ms) values (1, 'plans', 1); update message set room = 1");
  assert.equal(world.queue().write(message).kind, "requestReused");
  assert.equal(world.states().length, 2);
});

test("a message for a bot that is being removed, or with a text that can't be typed, isn't saved", async (context) => {
  const world = await deliveringWorld(context);
  world.write("update bot set removing_ms = 1 where id = 2");
  assert.equal(world.queue().write({ project: 1, to: [1, 2], text: "hello" }).kind, "botNotFound");
  assert.equal(world.queue().write({ project: 1, to: [1], text: "a\x1bb" }).kind, "invalidText");
  assert.equal(world.queue().write({ project: 1, to: [1], text: " " }).kind, "invalidText");
  assert.deepEqual(world.states(), []);
});

test("a message that waits is cancelled and never goes out, and one that arrived isn't", async (context) => {
  const world = await deliveringWorld(context, ["ana"]);
  write(world, "one", 1);
  write(world, "two", 1);
  await world.settle();
  world.receives(1);
  await world.advance(second);
  assert.deepEqual([world.queue().cancel(2), world.queue().cancel(2), world.queue().cancel(1), world.queue().cancel(9)], [true, false, false, false]);
  assert.deepEqual([world.states(), world.reasons()[1]], [["arrived", "cancelled"], "cancelled by the user"]);
});

test("a message in doubt says how to leave it, and after its cancel and the empty box the next one goes out", async (context) => {
  const world = await deliveringWorld(context, ["ana"]);
  write(world, "one", 1);
  write(world, "two", 1);
  await world.settle();
  await world.advance(30 * second);
  const [doubt, next] = viewOf(world).deliveries;
  assert.deepEqual([doubt?.state, doubt?.reason, doubt?.waysOut], ["unconfirmed", "no proof that it arrived", ["cancel", "newTerminal"]]);
  assert.deepEqual([next?.waitsBecause?.kind, next?.waysOut], ["inAnotherTurn", ["cancel"]]);
  assert.equal(world.queue().cancel(1), true);
  await world.settle();
  assert.deepEqual([reasonsOf(world), boxOf(world).because, world.terminals.sent.length], [["boxMayHaveText"], "unconfirmed message", 1]);
  assert.equal(world.queue().emptyBox(1, boxOf(world)), "emptied");
  await world.settle();
  assert.deepEqual([world.terminals.sent.length, world.released], [2, ["t1"]]);
});

test("a pause during a send lets it end and claims nothing new, not even a try that was already scheduled", async (context) => {
  const world = await deliveringWorld(context, ["ana"]);
  const answer = Promise.withResolvers<{ readonly kind: "refused"; readonly reason: "notIdle" }>();
  world.terminals.onSend = () => answer.promise;
  write(world, "one", 1);
  write(world, "two", 1);
  await world.settle();
  world.queue().pause();
  answer.resolve({ kind: "refused", reason: "notIdle" });
  await world.settle();
  await world.advance(10 * minute);
  assert.deepEqual([world.terminals.sent.length, world.states(), reasonsOf(world)], [1, ["waiting", "waiting"], ["paused", "paused"]]);
  world.terminals.onSend = async () => ({ kind: "started" });
  world.queue().goOn();
  await world.settle();
  assert.deepEqual([world.terminals.sent.length, world.queue().view().pause], [2, null]);
});

test("a pause between the reading of the terminal and the claim stops the message", async (context) => {
  const world = await deliveringWorld(context, ["ana"]);
  const read = context.mock.method(world.terminals, "read", async (address: Parameters<typeof world.terminals.read>[0]) => {
    world.queue().pause();
    read.mock.restore();
    return world.terminals.read(address);
  });
  write(world, "one", 1);
  await world.settle();
  assert.deepEqual([world.terminals.sent.length, world.states()], [0, ["waiting"]]);
});

test("a pause says who made it and how many messages will go out, without the ones of rooms and of bots that are off", async (context) => {
  const world = await deliveringWorld(context, ["ana", "bia"], { deliversRooms: false });
  world.write(inRoom);
  world.write("update bot set is_on = 0 where id = 2");
  world.queue().pause();
  const { now } = world.clock;
  world.clock.now += minute;
  world.queue().pause();
  write(world, "one", 1, 2);
  write(world, "two", 1);
  assert.deepEqual(world.queue().view().pause, { sinceMilliseconds: now, because: "user", willGoOut: 2 });
  world.write("update team set paused_because = 'firstStart'");
  assert.equal(world.queue().view().pause?.because, "firstStart");
});

function withMessages(world: World) {
  const [address, createdAtMilliseconds] = world.rows("select address, terminal_created_ms from session where bot = 1").flat();
  const session = { address: parseAddress(String(address)) ?? assert.fail(), createdAtMilliseconds: Number(createdAtMilliseconds) };
  const messages = createMessages({ terminals: world.terminals as never, agents: [], isReachable: () => true, answers: async () => true, onChange: () => undefined, onBox: (changed, held) => world.queue().boxChanged(changed, held) });
  world.boxes.of = messages.boxOf;
  return (keys: string) => messages.typed(session, keys);
}

test("text that is typed holds the queue with its reason, and Enter lets the message go out by itself", async (context) => {
  const world = await deliveringWorld(context, ["ana"]);
  const type = withMessages(world);
  type("draft");
  write(world, "one", 1);
  await world.settle();
  assert.deepEqual([reasonsOf(world), boxOf(world).because, world.held(1)], [["boxMayHaveText"], "typed text", "typed text"]);
  type("\r");
  await world.settle();
  assert.deepEqual([world.held(1), world.terminals.sent.length], [null, 1]);
});

test("the box is empty only as the page saw it: a newer key, another terminal, an old request or a restart is refused", async (context) => {
  const world = await deliveringWorld(context, ["ana"]);
  const type = withMessages(world);
  type("a");
  write(world, "one", 1);
  await world.settle();
  const shown = boxOf(world);
  type("b");
  const newer = boxOf(world);
  const attempts = [shown, { ...newer, address: "t9" }, { ...newer, createdAtMilliseconds: 1 }].map((box) => world.queue().emptyBox(1, box));
  assert.deepEqual([attempts, world.held(1), world.terminals.sent.length], [["changed", "changed", "changed"], "typed text", 0]);
  await world.stop();
  await world.start();
  assert.equal(world.queue().emptyBox(1, newer), "changed");
  world.boxes.of = () => ({ wasStopped: false, hasTypedText: false, uses: 0 });
  const box = boxOf(world);
  assert.equal(world.queue().emptyBox(1, box), "emptied");
  world.write("update session set held = 'typed text'");
  assert.equal(world.queue().emptyBox(1, box), "changed");
  assert.equal(world.queue().emptyBox(9, box), "changed");
});

test("the loop looks at a bot when its terminal changes, and not when another terminal does", async (context) => {
  const world = await deliveringWorld(context);
  world.status(1, "working");
  world.status(2, "working");
  world.queue().terminalsChanged();
  write(world, "one", 1);
  write(world, "two", 2);
  await world.settle();
  const reads = world.terminals.reads;
  world.queue().terminalsChanged();
  world.terminals.change("t3", { title: "other", status: null });
  world.queue().terminalsChanged();
  await world.settle();
  assert.equal(world.terminals.reads, reads);
  world.status(1, "idle");
  world.queue().terminalsChanged();
  await world.settle();
  assert.deepEqual([world.terminals.sent.map(({ to }) => to), world.terminals.reads], [["t1"], reads + 1]);
});

test("a notice of the app for another bot goes out without a new look at all of them", async (context) => {
  const world = await deliveringWorld(context, ["ana", "bia"]);
  world.fromBot(1, 2, "do it");
  world.loop().lookAtNew();
  await world.settle();
  await world.advance(30 * second);
  assert.deepEqual(world.terminals.sent.map(({ to }) => to), ["t2", "t1"]);
  assert.match(world.terminals.sent[1]?.text ?? "", /from="app"/);
});

test("ten bots with nothing open cost no call to hc and no timer", async (context) => {
  const world = await deliveringWorld(context, Array.from({ length: 10 }, (_, index) => `bot${index}`));
  world.queue().terminalsChanged();
  await world.lookAtAll();
  await world.advance(minute);
  assert.deepEqual([world.terminals.reads, world.terminals.sent.length, world.timers.size], [0, 0, 0]);
});

test("the stop leaves a reading that doesn't answer, and what it brings later isn't saved", async (context) => {
  const world = await deliveringWorld(context, ["ana"]);
  write(world, "one", 1);
  await world.settle();
  world.receives(1);
  const { find } = world.conversations;
  const late = Promise.withResolvers<void>();
  const asked = context.mock.method(world.conversations, "find", async (...given: Parameters<typeof find>) => {
    await late.promise;
    return find(...given);
  });
  const saved = context.mock.method(world.team().sessions, "saveConversation");
  const changed = context.mock.method(world.team().queue, "change");
  await world.advance(second);
  assert.equal(asked.mock.callCount(), 1);
  await world.stop();
  const errors = world.errors.length;
  late.resolve();
  await world.settle();
  assert.deepEqual([saved.mock.callCount(), changed.mock.callCount(), world.errors.length - errors], [0, 0, 0]);
});

test("the stop waits for a send that began, saves its answer, and claims nothing after it", async (context) => {
  const world = await deliveringWorld(context, ["ana"]);
  const answer = Promise.withResolvers<{ readonly kind: "refused"; readonly reason: "blocked" }>();
  world.terminals.onSend = () => answer.promise;
  write(world, "one", 1);
  write(world, "two", 1);
  await world.settle();
  let isStopped = false;
  const stopped = world.stop().then(() => (isStopped = true));
  await world.settle();
  assert.equal(isStopped, false);
  answer.resolve({ kind: "refused", reason: "blocked" });
  await stopped;
  assert.deepEqual([world.states(), world.terminals.sent.length], [["waiting", "waiting"], 1]);
});

test("each reason has a text for the bot that wrote", async (context) => {
  const world = await deliveringWorld(context);
  world.status(1, "working");
  world.fromBot(2, 1);
  const reasons = world.queue().whyWaits(1);
  assert.deepEqual([...reasons], [["ana", { kind: "working" }]]);
  assert.equal(waitText(reasons.get("ana") ?? assert.fail()), "it is working");
  assert.match(waitText({ kind: "boxMayHaveText", because: "stopped" }), /message box/);
  assert.match(waitText({ kind: "terminal", because: "unknown" }), /terminal/);
});

test("the keys of a bot's terminal reach the page together, and the ones of another terminal don't", async (context) => {
  const world = await deliveringWorld(context, ["ana"]);
  const sessionOf = (address: string) => world.terminals.live().find(({ session }) => session.address.terminal === address)?.session ?? assert.fail();
  const other = world.terminals.add({ labels: {} }).session;
  const before = world.changes();
  world.queue().typed(other);
  assert.equal(world.timers.size, 0);
  Array.from({ length: 5 }).forEach(() => world.queue().typed(sessionOf("t1")));
  assert.deepEqual([world.changes() - before, world.timers.size], [0, 1]);
  await world.advance(500);
  assert.equal(world.changes() - before, 1);
});

test("a database that fails after a step doesn't end the loop, and the new message is found later", async (context) => {
  const world = await deliveringWorld(context, ["ana"]);
  const failing = context.mock.method(world.team().queue, "waitingAfter", () => assert.fail("disk I/O error"));
  write(world, "one", 1);
  await world.settle();
  assert.equal(world.terminals.sent.length, 0);
  failing.mock.restore();
  world.loop().lookAtNew();
  await world.settle();
  assert.equal(world.terminals.sent.length, 1);
});
