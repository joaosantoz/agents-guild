import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { beat, createRoomLoop, graceAfterStart } from "../server/core/team/room-loop.ts";
import { headStart, turnMilliseconds } from "../server/core/team/room-turns.ts";
import { complete, deliveringWorld } from "./delivering-world.ts";
import { writeInRoom } from "./room-messages.ts";
import { writeIn } from "./team-folders.ts";

async function room(context: TestContext, text = "@ant @bay @cod") {
  const world = await deliveringWorld(context);
  world.team().rooms.createRoom({ project: 1, name: "plans", members: [1, 2, 3] }, 1);
  await world.askRooms();
  world.clock.now += graceAfterStart;
  const write = async (written: string) => {
    writeInRoom(world.team().rooms, 1, written, world.clock.now);
    world.loop().lookAtNew();
    await world.askRooms();
  };
  await write(text);
  const receives = async (bot: number) => {
    world.receives(bot);
    await world.look(bot);
  };
  return {
    ...world, write, receives,
    sentTo: () => world.terminals.sent.map(({ to }) => to),
    passed: () => world.rows("select mention.bot from mention where passed_ms is not null order by passed_ms, position").flat(),
    since: () => Number(world.rows("select counting_since_ms from team").flat()[0]),
    answer: async (bot: number, answer: string) => {
      await receives(bot);
      world.tell(bot, { kind: "reply", text: answer }, complete);
      world.status(bot, "idle");
      await world.look(bot);
      await world.advance(3000);
    },
  };
}

test("each bot goes by itself when the one before it answers, and reads its answer", async (context) => {
  const { answer, sentTo, terminals, timers, rows, errors } = await room(context);
  assert.deepEqual(sentTo(), ["t1"]);
  await answer(1, "First");
  assert.deepEqual(sentTo(), ["t1", "t2"]);
  assert.match(terminals.sent[1]?.text ?? "", /First/);
  await answer(2, "PASS");
  await answer(3, "Last");
  assert.deepEqual([sentTo(), rows("select text from message where author = 'bot'").flat(), errors], [["t1", "t2", "t3"], ["First", "Last"], []]);
  assert.equal(timers.size, 0);
});

test("the answer that calls another bot goes on by itself, and stops at the third one", async (context) => {
  const { answer, sentTo } = await room(context, "@ant go");
  await answer(1, "@bay look");
  await answer(2, "@ant look");
  await answer(1, "@bay again");
  assert.deepEqual(sentTo(), ["t1", "t2", "t1"]);
});

test("the room keeps the answer to its message, and its calls, when the end of a command begins another turn", async (context) => {
  for (const restarts of [false, true]) {
    const { receives, tell, status, look, lookAtAll, askRooms, advance, stop, start, sentTo, rows } = await room(context, "@ant go");
    await receives(1);
    tell(1, { kind: "reply", text: "@bay look" }, complete);
    await look(1);
    if (restarts) await stop();
    tell(1, { kind: "began" }, { kind: "reply", text: "The command ended" }, complete);
    if (restarts) await start();
    await askRooms();
    status(1, "idle");
    await lookAtAll();
    await advance(graceAfterStart + 3000);
    assert.deepEqual([rows("select text from message where author = 'bot'").flat(), sentTo()], [["@bay look"], ["t1", "t2"]], `restarts: ${restarts}`);
  }
});

test("the next bot of the room doesn't wait for work in the background, nor does a call to the bot that left it", async (context) => {
  const { receives, tell, look, advance, resting, sentTo, passed, answer, write } = await room(context, "@ant @bay");
  await receives(1);
  tell(1, { kind: "reply", text: "Started" }, complete);
  await look(1);
  await advance(10_000);
  assert.deepEqual(sentTo(), ["t1"]);
  resting.cached.add(1);
  await look(1);
  await advance(3000);
  assert.deepEqual(sentTo(), ["t1", "t2"]);
  await answer(2, "PASS");
  await write("@ant again");
  await advance(3000);
  assert.deepEqual([sentTo(), passed()], [["t1", "t2", "t1"], []]);
});

test("a silent bot loses the turn after 2 minutes, also when no bot of the room is ready", async (context) => {
  const { advance, passed, sentTo, status, write, askRooms, since, clock } = await room(context, "@ant nothing");
  await advance(turnMilliseconds + beat);
  assert.deepEqual([sentTo(), passed()], [["t1"], [1]]);
  [2, 3].forEach((bot) => status(bot, "unknown"));
  await write("@bay @cod");
  await askRooms();
  assert.ok(clock.now > since());
  await advance(turnMilliseconds);
  assert.deepEqual(passed(), [1, 2]);
  await advance(turnMilliseconds);
  assert.deepEqual(passed(), [1, 2, 3]);
});

test("a bot that is turned off, works or asks something of other work loses the turn at once, and goes when it can", async (context) => {
  for (const state of ["working", "blocked"] as const) {
    const world = await deliveringWorld(context);
    world.team().rooms.createRoom({ project: 1, name: "plans", members: [1, 2] }, 1);
    world.status(1, state);
    await world.askRooms();
    world.clock.now += graceAfterStart;
    writeInRoom(world.team().rooms, 1, "@ant @bay", world.clock.now);
    await world.askRooms();
    assert.deepEqual(world.terminals.sent.map(({ to }) => to), ["t2"], state);
    world.status(1, "idle");
    await world.look(1);
    assert.equal(world.terminals.sent.length, 1);
    await world.advance(turnMilliseconds + beat);
    assert.deepEqual(world.terminals.sent.map(({ to }) => to), ["t2", "t1"], state);
  }
});

test("without hc nobody loses the turn, and its return begins the 2 minutes again", async (context) => {
  const { advance, passed, link, askRooms, since, clock, roomClock, receives } = await room(context);
  await receives(1);
  await advance(turnMilliseconds - 10_000);
  link.isConnected = false;
  assert.equal(roomClock().isConnected, false);
  await askRooms();
  await advance(9 * turnMilliseconds);
  assert.deepEqual([passed(), roomClock().isConnected], [[], false]);
  link.isConnected = true;
  assert.equal(roomClock().isConnected, false);
  await askRooms();
  assert.deepEqual([passed(), since(), roomClock().isConnected], [[], clock.now, true]);
  await advance(turnMilliseconds - 1);
  assert.deepEqual(passed(), []);
  await advance(1);
  assert.deepEqual(passed(), [1]);
});

test("after the computer wakes nobody loses the turn, also when a bot looks before the room does", async (context) => {
  const { clock, look, passed, since, askRooms, sentTo } = await room(context);
  clock.now += 9 * turnMilliseconds;
  await look(2);
  assert.deepEqual([passed(), sentTo()], [[], ["t1"]]);
  await askRooms();
  assert.deepEqual([passed(), since()], [[], clock.now]);
});

test("a restart of the server doesn't begin the 2 minutes again", async (context) => {
  const { advance, stop, start, passed, since, lookAtAll, askRooms, clock, receives, link } = await room(context);
  await receives(1);
  const first = since();
  await advance(turnMilliseconds - 5000);
  await stop();
  link.isConnected = false;
  await start();
  await askRooms();
  link.isConnected = true;
  await lookAtAll();
  await askRooms();
  assert.equal(since(), first);
  await advance(graceAfterStart - 1);
  assert.deepEqual(passed(), []);
  await advance(1);
  assert.deepEqual([passed(), clock.now], [[1], first + turnMilliseconds - 5000 + graceAfterStart]);
});

async function stoppedInATurn(context: TestContext) {
  const world = await room(context);
  await world.receives(1);
  await world.stop();
  return {
    ...world,
    returns: async () => {
      world.clock.now += 3 * turnMilliseconds;
      world.link.isConnected = false;
      await world.start();
      await world.askRooms();
      await world.advance(2 * graceAfterStart);
      world.link.isConnected = true;
      await world.askRooms();
      await world.lookAtAll();
    },
  };
}

test("a turn that ended while the server was stopped lets the next bot read its answer, without the whole wait", async (context) => {
  const { returns, tell, status, advance, sentTo, terminals, passed } = await stoppedInATurn(context);
  tell(1, { kind: "reply", text: "Said without the server" }, complete);
  status(1, "idle");
  await returns();
  await advance(5000);
  assert.deepEqual([sentTo(), passed()], [["t1", "t2"], []]);
  assert.match(terminals.sent[1]?.text ?? "", /Said without the server/);
});

test("a turn without an answer is lost right after the first 30 s of connection, also when a call comes in the middle", async (context) => {
  const { returns, advance, write, sentTo, passed } = await stoppedInATurn(context);
  await returns();
  await advance(graceAfterStart / 2);
  await write("@cod again");
  await advance(graceAfterStart / 2 - 1);
  assert.deepEqual([sentTo(), passed()], [["t1"], []]);
  await advance(1);
  assert.deepEqual([sentTo(), passed()], [["t1", "t2"], [1]]);
});

test("a turn lost before the restart stays lost", async (context) => {
  const { advance, receives, stop, start, askRooms, passed, roomClock, sentTo } = await room(context);
  await receives(1);
  await advance(turnMilliseconds);
  await stop();
  await start();
  await askRooms();
  assert.deepEqual([passed(), sentTo(), roomClock().isConnected], [[1], ["t1", "t2"], false]);
});

test("a long time without calls doesn't move the start of the count", async (context) => {
  const { answer, clock, write, since } = await room(context, "@ant one");
  const first = since();
  await answer(1, "Done");
  clock.now += 9 * turnMilliseconds;
  await write("@ant two");
  assert.equal(since(), first);
});

test("in a pause nothing is lost, and its end begins the count again", async (context) => {
  const { advance, passed, queue, since, clock, receives } = await room(context);
  await receives(1);
  queue().pause();
  await advance(9 * turnMilliseconds);
  assert.deepEqual(passed(), []);
  queue().goOn();
  await advance(1);
  assert.deepEqual([passed(), since()], [[], clock.now - 1]);
});

test("a ready bot that lost the turn holds a newer call for 10 s at most", async (context) => {
  const { sentTo, status, write, advance, team, typed } = await room(context, "@ant @bay");
  assert.deepEqual(sentTo(), ["t1"]);
  typed.add("t2");
  await advance(2 * turnMilliseconds);
  team().rooms.removeMember(1, 1, 5);
  status(2, "idle");
  await write("@cod");
  assert.deepEqual(sentTo(), ["t1"]);
  await advance(headStart);
  assert.deepEqual(sentTo(), ["t1", "t3"]);
});

test("an error in the reading of the rooms is told, and the next look goes on", async (context) => {
  const { path, askRooms, errors, advance, passed, receives } = await room(context);
  const sql = (text: string) => writeIn(path, text);
  await receives(1);
  sql("alter table member rename to away; alter table room rename to elsewhere");
  await askRooms();
  assert.ok(errors.length);
  sql("alter table elsewhere rename to room; alter table away rename to member");
  await advance(turnMilliseconds + beat);
  assert.equal(passed()[0], 1);
});

test("a look that finds nothing new wakes no bot, and the page hears of a turn lost while nobody can go", async (context) => {
  const { askRooms, terminals, changes, advance, receives, status, passed } = await room(context);
  await receives(1);
  [2, 3].forEach((bot) => status(bot, "unknown"));
  await advance(turnMilliseconds - 1);
  const [reads, told] = [terminals.reads, changes()];
  await askRooms();
  assert.deepEqual([terminals.reads, changes()], [reads, told]);
  await advance(1);
  assert.deepEqual([passed(), changes()], [[1], told + 1]);
});

test("the loop begins the count by itself, and wakes a free bot only once", async () => {
  const call = { message: 1, author: { kind: "user" }, calledAtMilliseconds: 1, position: 0, passedAtMilliseconds: null } as const;
  const called = { delivery: 5, bot: 7, state: "waiting", calls: [call], sendingAtMilliseconds: null, isBotOn: true, isBotHeld: false, isInAnotherTurn: false } as const;
  const begun: number[] = [];
  const woken: number[] = [];
  const store = {
    roomLines: () => [{ room: 1, called: [called], lastEndAtMilliseconds: null, lastPassAtMilliseconds: null, lastLateTurn: null }],
    countingSince: () => begun.at(-1) ?? null,
    beginCount: (now: number) => void begun.push(now),
    savePasses: () => assert.fail(),
  };
  const loop = createRoomLoop({ store, isPaused: () => false, bot: () => null, terminals: () => [], isConnected: () => true, now: () => 10, after: () => () => undefined, wake: (bot) => void woken.push(bot), onChange: () => undefined, onError: (error) => assert.fail(String(error)) });
  for (const expected of [[7], [7]]) {
    loop.ask();
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual([begun, woken], [[10], expected]);
  }
  loop.stop();
});
