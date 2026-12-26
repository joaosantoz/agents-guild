import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { graceAfterStart } from "../server/core/team/room-loop.ts";
import { complete, deliveringWorld, failed, limited } from "./delivering-world.ts";
import { writeInRoom } from "./room-messages.ts";

const second = 1000;
const minute = 60 * second;

async function worldWith(context: TestContext, names: readonly string[] = ["ant"]) {
  const world = await deliveringWorld(context, names);
  const queueOf = (bot = 1) => world.queue().view().bots.find((queue) => queue.bot === bot) ?? assert.fail(`the bot ${bot} has nothing open`);
  const failTurn = async () => {
    world.receives(1);
    world.tell(1, failed(false));
    world.status(1, "error");
    world.queue().terminalsChanged();
    await world.settle();
    await world.advance(5 * second);
  };
  const doubt = async (...texts: readonly string[]) => {
    texts.forEach((text) => world.queue().write({ project: 1, to: [1], text }));
    await world.settle();
    await world.advance(30 * second);
    assert.equal(world.states()[0], "unconfirmed");
  };
  return { ...world, queueOf, failTurn, doubt };
}

test("send again looks for the mark once more, and only then makes one new delivery, which waits for the empty box", async (context) => {
  const world = await worldWith(context);
  await world.doubt("one");
  assert.deepEqual(world.queueOf().deliveries[0]?.waysOut, ["cancel", "sendAgain", "newTerminal"]);
  assert.deepEqual(await Promise.all([world.queue().sendAgain(1), world.queue().sendAgain(1)]), ["called", "notInDoubt"]);
  await world.settle();
  assert.deepEqual([world.states(), world.terminals.sent.length, world.queueOf().box?.because], [["cancelled", "waiting"], 1, "unconfirmed message"]);
  world.queue().emptyBox(1, world.queueOf().box ?? assert.fail());
  await world.settle();
  assert.deepEqual([world.states(), world.terminals.sent.length], [["cancelled", "sending"], 2]);
  assert.deepEqual([await world.queue().sendAgain(1), await world.queue().sendAgain(9)], ["notInDoubt", "notInDoubt"]);
});

test("a message in doubt isn't sent again to an archived bot, and stays in doubt", async (context) => {
  const world = await worldWith(context);
  await world.doubt("one");
  world.write("update bot set is_on = 0, archived_ms = 5 where id = 1");
  assert.equal(await world.queue().sendAgain(1), "botArchived");
  assert.deepEqual(world.states(), ["unconfirmed"]);
});

test("a message that had arrived isn't sent again, and its turn is followed", async (context) => {
  const world = await worldWith(context);
  await world.doubt("one");
  world.receives(1);
  assert.equal(await world.queue().sendAgain(1), "arrived");
  await world.settle();
  assert.deepEqual([world.states(), world.terminals.sent.length], [["arrived"], 1]);
  assert.equal(await world.queue().sendAgain(1), "notInDoubt");
});

test("a conversation that can't be read, or that never answers, sends nothing again", async (context) => {
  const world = await worldWith(context);
  await world.doubt("one");
  world.broken.conversations = true;
  assert.equal(await world.queue().sendAgain(1), "unreadable");
  world.broken.conversations = false;
  const never = context.mock.method(world.conversations, "find", () => new Promise<never>(() => undefined));
  const asked = world.queue().sendAgain(1);
  await world.advance(30 * second);
  assert.equal(await asked, "unreadable");
  never.mock.restore();
  assert.deepEqual([world.states(), world.terminals.sent.length], [["unconfirmed"], 1]);
});

test("a message that the user cancels while the app looks for its mark isn't sent again", async (context) => {
  const world = await worldWith(context);
  await world.doubt("one");
  const asked = world.queue().sendAgain(1);
  world.queue().cancel(1);
  assert.equal(await asked, "notInDoubt");
  assert.deepEqual(world.states(), ["cancelled"]);
});

test("try now sends the next try at once, and give up ends the message and lets the next one go", async (context) => {
  const world = await worldWith(context);
  world.queue().write({ project: 1, to: [1], text: "one" });
  world.queue().write({ project: 1, to: [1], text: "two" });
  await world.settle();
  assert.deepEqual([world.queue().tryNow(1), world.queue().giveUp(1), world.queue().tryNow(9)], [false, false, false]);
  await world.failTurn();
  assert.deepEqual([world.queueOf().deliveries[0]?.waysOut, world.terminals.sent.length], [["tryNow", "giveUp"], 1]);
  assert.equal(world.queue().tryNow(1), true);
  await world.settle();
  assert.equal(world.terminals.sent.length, 2);
  await world.failTurn();
  assert.equal(world.queue().giveUp(1), true);
  await world.settle();
  assert.deepEqual([world.states(), world.reasons()[0]], [["failed", "sending"], "the user gave up"]);
  assert.match(world.terminals.sent[2]?.text ?? "", /two/);
});

test("a try that is asked for now still waits for a paused team", async (context) => {
  const world = await worldWith(context);
  world.queue().write({ project: 1, to: [1], text: "one" });
  await world.settle();
  await world.failTurn();
  world.queue().pause();
  assert.equal(world.queue().tryNow(1), true);
  await world.settle();
  await world.advance(minute);
  assert.equal(world.terminals.sent.length, 1);
  world.queue().goOn();
  await world.settle();
  assert.equal(world.terminals.sent.length, 2);
});

test("after two failed turns the user lets the bot go on, only for the failures that the page showed", async (context) => {
  const world = await worldWith(context, ["ant", "bay"]);
  const fail = (at: number) => world.write(`insert into message (project, author, text, created_ms) values (1, 'user', 'x', 1); insert into delivery (message, project, bot) select max(id), 1, 1 from message;
    insert into mark (text, delivery, kind, sending_ms) select 'old ${at}', max(id), 'message', 1 from delivery; update delivery set state = 'failed', session = 1, mark = 'old ${at}', sending_ms = 1, ended_ms = ${at} where id = (select max(id) from delivery)`);
  fail(10);
  world.queue().pause();
  world.fromBot(2, 1);
  assert.equal(world.queueOf().stoppedByFailures, null);
  fail(20);
  world.queue().goOn();
  await world.settle();
  assert.deepEqual([world.queueOf().stoppedByFailures, world.queueOf().deliveries[0]?.waitsBecause?.kind], [{ lastFailureAtMilliseconds: 20 }, "twoFailedTurns"]);
  fail(30);
  assert.deepEqual([world.queue().goOnWith(1, 20), world.queue().goOnWith(2, 20)], [false, false]);
  await world.settle();
  assert.equal(world.terminals.sent.length, 0);
  assert.equal(world.queue().goOnWith(1, 30), true);
  await world.settle();
  assert.deepEqual([world.terminals.sent.length, world.queue().goOnWith(1, 30)], [1, false]);
});

test("a held pair is released for both bots, only for the hold that the page showed", async (context) => {
  const world = await worldWith(context, ["ant", "bay"]);
  world.write("insert into pair_hold (first_bot, second_bot, held_ms) values (1, 2, 5)");
  world.fromBot(1, 2);
  world.fromBot(2, 1);
  await world.look(1, 2);
  const [delivery] = world.queueOf(2).deliveries;
  assert.deepEqual([delivery?.waitsBecause, delivery?.author], [{ kind: "pairHeld", sinceMilliseconds: 5 }, { kind: "bot", bot: 1, name: "ant" }]);
  assert.deepEqual([world.queue().releasePair(2, { other: 1, heldAtMilliseconds: 4 }), world.terminals.sent.length], [false, 0]);
  assert.equal(world.queue().releasePair(2, { other: 1, heldAtMilliseconds: 5 }), true);
  await world.settle();
  assert.deepEqual(world.terminals.sent.map(({ to }) => to).toSorted(), ["t1", "t2"]);
  assert.equal(world.queue().releasePair(2, { other: 1, heldAtMilliseconds: 5 }), false);
});

test("with the team paused each action is saved, and nothing is typed until the user continues", async (context) => {
  const inDoubt = await worldWith(context);
  await inDoubt.doubt("one");
  inDoubt.queue().pause();
  assert.equal(await inDoubt.queue().sendAgain(1), "called");
  inDoubt.queue().emptyBox(1, inDoubt.queueOf().box ?? assert.fail());
  await inDoubt.settle();
  await inDoubt.advance(minute);
  assert.deepEqual([inDoubt.states(), inDoubt.terminals.sent.length], [["cancelled", "waiting"], 1]);
  inDoubt.queue().goOn();
  await inDoubt.settle();
  assert.equal(inDoubt.terminals.sent.length, 2);

  const failing = await worldWith(context);
  failing.queue().write({ project: 1, to: [1], text: "one" });
  await failing.settle();
  await failing.failTurn();
  failing.queue().write({ project: 1, to: [1], text: "two" });
  failing.queue().pause();
  assert.deepEqual([failing.queue().giveUp(1), failing.queue().giveUp(1), failing.queue().tryNow(1)], [true, false, false]);
  await failing.settle();
  assert.deepEqual([failing.states(), failing.terminals.sent.length], [["failed", "waiting"], 1]);

  const pair = await worldWith(context, ["ant", "bay"]);
  pair.write("insert into pair_hold (first_bot, second_bot, held_ms) values (1, 2, 5)");
  pair.fromBot(1, 2);
  pair.queue().pause();
  assert.equal(pair.queue().releasePair(1, { other: 2, heldAtMilliseconds: 5 }), true);
  await pair.settle();
  assert.equal(pair.terminals.sent.length, 0);
  pair.queue().goOn();
  await pair.settle();
  assert.equal(pair.terminals.sent.length, 1);
});

test("try now pressed twice sends one try, and is refused while that try runs", async (context) => {
  const world = await worldWith(context);
  world.queue().write({ project: 1, to: [1], text: "one" });
  await world.settle();
  await world.failTurn();
  assert.deepEqual([world.queue().tryNow(1), world.queue().tryNow(1)], [true, true]);
  await world.settle();
  assert.deepEqual([world.terminals.sent.length, world.queue().tryNow(1), world.queue().giveUp(1)], [2, false, false]);
});

test("when the first message arrives after \"send again\", the new one still waits for the box, where the user can cancel it", async (context) => {
  const world = await worldWith(context);
  await world.doubt("one");
  assert.equal(await world.queue().sendAgain(1), "called");
  world.receives(1);
  await world.look(1);
  await world.settle();
  assert.deepEqual([world.states(), world.terminals.sent.length, world.queue().cancel(2)], [["cancelled", "waiting"], 1, true]);
});

async function tryInDoubt(context: TestContext, ask: (world: Awaited<ReturnType<typeof worldWith>>) => void | Promise<void> = (world) => void world.fromUser("delete the oldest line", 1)) {
  const world = await worldWith(context, ["ant", "bay"]);
  await ask(world);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  world.tell(1, failed(true));
  world.status(1, "error");
  await world.look(1);
  world.terminals.onSend = async () => ({ kind: "unconfirmed" });
  await world.advance(100 * second);
  assert.deepEqual([world.states()[0], world.terminals.sent.filter(({ to }) => to === "t1").length], ["unconfirmed", 2]);
  world.terminals.onSend = async () => ({ kind: "started" });
  const empty = async () => {
    world.queue().emptyBox(1, world.queueOf().box ?? assert.fail("no box is held"));
    await world.settle();
    await world.advance(10 * second);
  };
  const sentTo = (address: string) => world.terminals.sent.filter(({ to }) => to === address).map(({ text }) => (text.includes("Go on with the last message") ? "go on" : "message"));
  const openAgain = async () => {
    world.terminals.finish(world.terminalOf(1), { reason: "killed", exitCode: null });
    world.write(`update session set ended_ms = ${world.clock.now} where bot = 1 and ended_ms is null`);
    world.openBot(1);
    await world.look(1);
  };
  return { ...world, empty, sentTo, openAgain };
}

test("send again on a try in doubt sends only the text to go on, once, also when it is pressed twice", async (context) => {
  const world = await tryInDoubt(context);
  assert.deepEqual(await Promise.all([world.queue().sendAgain(1), world.queue().sendAgain(1)]), ["called", "notInDoubt"]);
  await world.settle();
  await world.advance(minute);
  assert.deepEqual([world.states(), world.sentTo("t1"), world.queueOf().box?.because, world.queueOf().deliveries[0]?.waysOut], [["arrived"], ["message", "go on"], "unconfirmed message", ["tryNow", "giveUp"]]);
  await world.empty();
  assert.deepEqual([world.states(), world.sentTo("t1")], [["sending"], ["message", "go on", "go on"]]);
  world.receives(1);
  world.tell(1, { kind: "reply", text: "done" }, complete);
  world.status(1, "idle");
  await world.look(1);
  await world.advance(minute);
  assert.deepEqual([world.states(), world.sentTo("t1").length, world.errors], [["finished"], 3, []]);
});

async function askInRoom({ team, askRooms, clock, loop }: Awaited<ReturnType<typeof worldWith>>): Promise<void> {
  team().rooms.createRoom({ project: 1, name: "plans", members: [1, 2] }, 1);
  await askRooms();
  clock.now += graceAfterStart;
  writeInRoom(team().rooms, 1, "@ant delete the oldest line", clock.now);
  loop().lookAtNew();
  await askRooms();
}

test("send again on a try in doubt calls the bot of a room once", async (context) => {
  const world = await tryInDoubt(context, askInRoom);
  assert.equal(await world.queue().sendAgain(1), "called");
  await world.empty();
  assert.deepEqual([world.states(), world.sentTo("t1"), world.rows("select carried_by, waits from mention")], [["sending"], ["message", "go on", "go on"], [[1, 0]]]);
});

test("a try in doubt whose mark appears after send again isn't repeated", async (context) => {
  const world = await tryInDoubt(context);
  assert.equal(await world.queue().sendAgain(1), "called");
  world.receives(1);
  world.tell(1, { kind: "reply", text: "done" }, complete);
  world.status(1, "idle");
  await world.empty();
  assert.deepEqual([world.states(), world.sentTo("t1")], [["finished"], ["message", "go on"]]);
});

test("a restart between send again and the send keeps the try, and sends it once", async (context) => {
  const world = await tryInDoubt(context);
  assert.equal(await world.queue().sendAgain(1), "called");
  await world.stop();
  await world.start();
  await world.lookAtAll();
  assert.deepEqual([world.states(), world.sentTo("t1").length], [["arrived"], 2]);
  await world.empty();
  assert.deepEqual([world.states(), world.sentTo("t1")], [["sending"], ["message", "go on", "go on"]]);
});

test("a try that was asked for again goes to the terminal that opens the same conversation, before the messages that wait", async (context) => {
  const world = await tryInDoubt(context);
  assert.equal(await world.queue().sendAgain(1), "called");
  world.fromUser("another", 1);
  await world.openAgain();
  await world.advance(10 * second);
  assert.deepEqual([world.states(), world.sentTo("t1"), world.sentTo(world.terminalOf(1))], [["sending", "waiting"], ["message", "go on"], ["go on"]]);
});

test("in another conversation the bot doesn't know the message, so it goes out whole", async (context) => {
  const other = await tryInDoubt(context);
  other.write("update session set conversation = 'another' where bot = 1 and ended_ms is null");
  assert.equal(await other.queue().sendAgain(1), "called");
  assert.deepEqual(other.states(), ["cancelled", "waiting"]);
  await other.empty();
  assert.deepEqual([other.states(), other.sentTo("t1")], [["cancelled", "sending"], ["message", "go on", "message"]]);
});

test("a try that was asked for again goes back to doubt when the bot opens in another conversation", async (context) => {
  const world = await tryInDoubt(context);
  world.queue().pause();
  assert.equal(await world.queue().sendAgain(1), "called");
  world.terminals.finish(world.terminalOf(1), { reason: "killed", exitCode: null });
  world.write(`update session set ended_ms = ${world.clock.now} where bot = 1 and ended_ms is null`);
  world.openBot(1);
  world.write("update session set conversation = 'another' where bot = 1 and ended_ms is null");
  await world.look(1);
  world.queue().goOn();
  await world.settle();
  await world.advance(minute);
  assert.deepEqual([world.states(), world.terminals.sent.length], [["unconfirmed"], 2]);
});

test("the bot that wrote a message hears that it arrived, and that only the try is in doubt", async (context) => {
  const world = await tryInDoubt(context, ({ fromBot }) => void fromBot(2, 1));
  assert.equal(await world.queue().sendAgain(1), "called");
  await world.settle();
  const told = world.rows("select text from message where author = 'app'").flat();
  assert.deepEqual(told, ["Your message 1 to ant arrived, and the model failed. The app asked ant to go on, and that try is in doubt. The app doesn't try again by itself."]);
});

test("a bot that left the room gets no try, as it gets no message", async (context) => {
  const world = await tryInDoubt(context, askInRoom);
  world.write("delete from member where bot = 1");
  assert.equal(await world.queue().sendAgain(1), "notMember");
  await world.settle();
  assert.deepEqual([world.states(), world.sentTo("t1").length], [["cancelled"], 2]);
});

test("the bot that wrote a message hears that it arrived, also when it goes out whole in another conversation", async (context) => {
  const world = await tryInDoubt(context, ({ fromBot }) => void fromBot(2, 1));
  world.write("update session set conversation = 'another' where bot = 1 and ended_ms is null");
  assert.equal(await world.queue().sendAgain(1), "called");
  const told = world.rows("select text from message where author = 'app' order by id desc limit 1").flat();
  assert.deepEqual(told, ["Your message 1 to ant arrived, and the model failed. The conversation of ant isn't the same any more, so the user asked the app to send the message again. The app does it: don't write the message again."]);
});

test("a try that was asked for again waits behind a message that waits for a limit, when both go to the next terminal", async (context) => {
  const world = await tryInDoubt(context);
  await world.openAgain();
  world.fromUser("another", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  world.tell(1, limited(world.clock.now + 60 * minute));
  world.status(1, "error");
  await world.look(1);
  assert.deepEqual(world.states(), ["unconfirmed", "arrived"]);
  world.terminals.finish(world.terminalOf(1), { reason: "killed", exitCode: null });
  world.write(`update session set ended_ms = ${world.clock.now} where bot = 1 and ended_ms is null`);
  await world.look(1);
  assert.equal(await world.queue().sendAgain(1), "called");
  world.openBot(1);
  await world.look(1);
  await world.advance(5 * second);
  assert.deepEqual([world.states(), world.rows("select id from delivery where session = (select max(id) from session where bot = 1)"), world.errors], [["arrived", "arrived"], [[2]], []]);
});
