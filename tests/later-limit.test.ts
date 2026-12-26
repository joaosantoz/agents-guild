import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { complete, deliveringWorld, failed, limited } from "./delivering-world.ts";
import { createCrashes } from "../server/core/team/crashes.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import { afterEvent } from "../server/core/team/delivery.ts";
import { graceAfterStart } from "../server/core/team/room-loop.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { userRules } from "../server/core/team/user-calls.ts";
import { writeInRoom } from "./room-messages.ts";

const minute = 60_000;
// The limit ends after three of these.
const part = 4 * minute;
type Told = Parameters<Awaited<ReturnType<typeof deliveringWorld>>["tell"]>[1];
const work = (key: string): Told => ({ kind: "work", change: { kind: "answered", calls: [], work: { key, kind: "command", name: "tests", startedAtMilliseconds: 2 }, nameOfCall: true, stopped: [] } });
const reply = (text: string): Told => ({ kind: "reply", text });

async function team(context: TestContext) {
  const world = await deliveringWorld(context, ["ant", "bay", "cod"], { ...deliveryRules, user: userRules("zoe") });
  world.team().rooms.createRoom({ project: 1, name: "plans", members: [1, 2, 3] }, 1);
  await world.askRooms();
  world.clock.now += graceAfterStart;
  world.followLater();
  const answers = async (text: string, ...works: readonly string[]) => {
    world.receives(1);
    await world.look(1);
    world.works.running.set(1, [...(world.works.running.get(1) ?? []), ...works]);
    world.tell(1, ...works.map(work), reply(text), complete);
    world.status(1, "done");
    await world.look(1);
    await world.advance(3000);
  };
  const asksInRoom = async (...works: readonly string[]) => {
    writeInRoom(world.team().rooms, 1, "@ant run the tests", world.clock.now);
    world.loop().lookAtNew();
    await world.askRooms();
    await answers("Started", ...works);
  };
  const asks = async (...works: readonly string[]) => {
    world.fromUser("run the tests", 1);
    await world.look(1);
    await answers("I will tell you", ...works);
  };
  const reaches = async (end: Told, ...works: readonly string[]) => {
    world.works.running.delete(1);
    world.tell(1, { kind: "began", works }, end);
    world.status(1, "error");
    await world.advance(9000);
  };
  const goesOnAlone = async (...entries: readonly Told[]) => {
    world.tell(1, ...entries);
    world.status(1, "done");
    await world.advance(9000);
  };
  const restart = async () => {
    await world.stop();
    await world.start();
    world.followLater();
    world.loop().lookAtAll();
    await world.settle();
  };
  const sent = () => world.terminals.sent.length;
  const inRoom = () => world.rows("select text from message where room = 1 and author = 'bot' order by id").flat();
  const texts = () => world.rows("select text from message where author = 'bot' order by id").flat();
  const open = () => world.rows("select key from left_work where done_ms is null order by key").flat();
  const goOns = () => world.rows("select delivery.state from delivery join message on message.id = delivery.message where message.text like 'A usage limit%' order by delivery.id").flat();
  return { ...world, asks, asksInRoom, answers, reaches, goesOnAlone, restart, sent, inRoom, texts, open, goOns };
}

const inThreeParts = (world: { readonly clock: { readonly now: number } }) => limited(world.clock.now + 3 * part);

test("a later turn that reached the limit goes on once, 3 minutes after the hour", async (context) => {
  const world = await team(context);
  await world.asks("a");
  const until = world.clock.now + 3 * part;
  await world.reaches(limited(until), "a");
  await world.advance(until + 2 * minute - world.clock.now);
  assert.deepEqual([world.sent(), world.open()], [1, ["a"]]);
  await world.advance(2 * minute);
  assert.equal(world.sent(), 2);
  assert.match(world.terminals.sent[1]?.text ?? "", /^<guild id="m2" from="app">\nA usage limit stopped your last turn/);
  await world.answers("Passed");
  await world.advance(9 * part);
  assert.deepEqual([world.sent(), world.texts(), world.open(), world.errors], [2, ["I will tell you", "Passed"], [], []]);
});

test("in a room, the text of the turn that goes on enters once, as the later text of the answer", async (context) => {
  const world = await team(context);
  await world.asksInRoom("a");
  await world.reaches(inThreeParts(world), "a");
  await world.advance(4 * part);
  await world.answers("Passed, @bay look\n\n@zoe may I merge?");
  await world.advance(part);
  assert.deepEqual(world.inRoom(), ["Started", "Passed, @bay look\n\n@zoe may I merge?"]);
  assert.deepEqual(world.texts(), world.inRoom());
  assert.deepEqual(world.rows("select quoted, depth from message where author = 'bot' order by id").at(-1), [2, 2]);
  assert.deepEqual(world.rows("select bot from mention where message = (select max(message) from later_answer)"), [[2]]);
  assert.deepEqual(world.team().inbox.calls().map(({ paragraph, place }) => [paragraph, place.kind]), [["@zoe may I merge?", "room"]]);
  assert.deepEqual([world.open(), world.goOns(), world.errors], [[], ["finished"], []]);
});

test("the work that the bot leaves in the turn that goes on brings another later text", async (context) => {
  const world = await team(context);
  await world.asksInRoom("a");
  await world.reaches(inThreeParts(world), "a");
  await world.advance(4 * part);
  await world.answers("Again", "b");
  assert.deepEqual(world.open(), ["b"]);
  world.works.running.delete(1);
  await world.goesOnAlone({ kind: "began", works: ["b"] }, reply("Passed"), complete);
  assert.deepEqual([world.inRoom(), world.open(), world.sent()], [["Started", "Again", "Passed"], [], 2]);
});

test("an agent that goes on by itself after the hour gets no message, and its text enters once", async (context) => {
  for (const ask of ["asks", "asksInRoom"] as const) {
    const world = await team(context);
    await world[ask]("a");
    await world.reaches(inThreeParts(world), "a");
    await world.advance(3 * part);
    await world.goesOnAlone(reply("Passed"), complete);
    await world.advance(9 * part);
    assert.deepEqual([world.sent(), world.texts().slice(1), world.open(), world.goOns()], [1, ["Passed"], [], []], ask);
  }
});

test("a message to go on that still waits is cancelled when the agent went on by itself", async (context) => {
  const world = await team(context);
  await world.asksInRoom("a");
  await world.reaches(inThreeParts(world), "a");
  world.team().queue.pause(world.clock.now);
  await world.advance(4 * part);
  assert.deepEqual([world.goOns(), world.sent()], [["waiting"], 1]);
  await world.goesOnAlone(reply("Passed"), complete);
  assert.deepEqual([world.goOns(), world.inRoom(), world.open()], [["cancelled"], ["Started", "Passed"], []]);
  assert.equal(world.reasons().at(-1), "the turn that it continues doesn't need it anymore");
  world.team().queue.endPause(world.clock.now);
  await world.look(1);
  await world.advance(part);
  assert.equal(world.sent(), 1);
});

test("a restart before the hour, or while the message waits, gives one message", async (context) => {
  const world = await team(context);
  await world.asks("a");
  await world.reaches(inThreeParts(world), "a");
  await world.restart();
  world.team().queue.pause(world.clock.now);
  await world.advance(4 * part);
  assert.deepEqual([world.goOns(), world.sent()], [["waiting"], 1]);
  await world.restart();
  await world.advance(minute);
  world.team().queue.endPause(world.clock.now);
  await world.look(1);
  await world.advance(minute);
  assert.deepEqual([world.goOns(), world.sent()], [["unconfirmed"], 2]);
});

test("what the user decided after the limit wins", async (context) => {
  const decisions: Readonly<Record<string, (world: Awaited<ReturnType<typeof team>>) => void>> = {
    "a bot that is off": (world) => world.write(`update session set ended_ms = ${world.clock.now} where bot = 1; update bot set is_on = 0 where id = 1`),
    "a Stop that holds the terminal": (world) => world.write("update session set held = 'stopped' where bot = 1"),
    "a Stop of the turn": (world) => world.write(`insert into turn_stop (bot, session, asked_ms) values (1, 1, ${world.clock.now})`),
    "another conversation": (world) => world.write("update session set conversation = 'new' where bot = 1"),
  };
  for (const [name, decide] of Object.entries(decisions)) {
    for (const isAsked of name === "another conversation" ? [false, true] : [false]) {
      const world = await team(context);
      await world.asksInRoom("a");
      await world.reaches(inThreeParts(world), "a");
      if (isAsked) {
        world.team().queue.pause(world.clock.now);
        await world.advance(4 * part);
        assert.deepEqual(world.goOns(), ["waiting"]);
      }
      decide(world);
      await world.advance(4 * part);
      assert.deepEqual([world.sent(), world.goOns(), world.open()], [1, isAsked ? ["cancelled"] : [], []], `${name}, ${isAsked}`);
    }
  }
});

test("a message to go on that the user cancels ends the wait, and one that the terminal opens again in the same conversation doesn't", async (context) => {
  const world = await team(context);
  await world.asks("a");
  await world.reaches(inThreeParts(world), "a");
  world.write(`update session set ended_ms = ${world.clock.now} where bot = 1`);
  await world.advance(minute);
  assert.deepEqual(world.open(), ["a"]);
  world.openBot(1);
  world.team().queue.pause(world.clock.now);
  await world.advance(4 * part);
  assert.deepEqual(world.goOns(), ["waiting"]);
  const delivery = Number(world.rows("select max(id) from delivery").flat()[0]);
  world.team().queue.change(delivery, deliveryRules.cancelledByUser, world.clock.now);
  await world.advance(4 * part);
  assert.deepEqual([world.goOns(), world.open(), world.sent()], [["cancelled"], [], 1]);
});

test("a turn that told the works of two answers goes on once, and its text enters no room", async (context) => {
  const world = await team(context);
  await world.asksInRoom("a");
  await world.asksInRoom("b");
  await world.reaches(inThreeParts(world), "a", "b");
  await world.advance(4 * part);
  assert.deepEqual([world.goOns(), world.open(), world.sent()], [["unconfirmed"], ["a", "b"], 3]);
  await world.answers("Mixed");
  await world.advance(4 * part);
  assert.deepEqual([world.inRoom(), world.texts().at(-1), world.open(), world.sent()], [["Started", "Started"], "Mixed", [], 3]);
});

test("another message to the bot takes the place of the one to go on", async (context) => {
  const world = await team(context);
  await world.asks("a");
  await world.reaches(inThreeParts(world), "a");
  world.fromUser("and now?", 1);
  await world.look(1);
  await world.advance(4 * part);
  assert.deepEqual([world.sent(), world.goOns()], [2, []]);
  await world.answers("Here");
  await world.advance(4 * part);
  assert.deepEqual([world.sent(), world.goOns(), world.open()], [2, [], []]);
});

test("the open run of a card brings only its reminder", async (context) => {
  const world = await team(context);
  await world.asks("a");
  world.write("insert into card (id, project, number, title, position) values (1, 1, 1, 'x', 1); insert into card_run (id, card, project, bot, card_version, started_ms) values (1, 1, 1, 1, 1, 1)");
  await world.reaches(inThreeParts(world), "a");
  await world.advance(4 * part);
  assert.deepEqual([world.goOns(), world.open()], [[], ["a"]]);
  world.write("update card_run set state = 'needs user' where id = 1");
  await world.advance(minute);
  assert.deepEqual([world.goOns(), world.sent()], [["unconfirmed"], 2]);
});

test("a run held by a reminder of the bot itself doesn't stop the message to go on", async (context) => {
  const world = await team(context);
  await world.asks("a");
  const sent = world.clock.now;
  world.write(`insert into card (id, project, number, title, position) values (1, 1, 1, 'x', 1); insert into card_run (id, card, project, bot, card_version, started_ms) values (1, 1, 1, 1, 1, 1);
    insert into message (id, project, author, text, run, run_part, created_ms) values (90, 1, 'user', 'card', 1, 'card', 1); insert into delivery (id, message, project, bot) values (90, 90, 1, 1);
    insert into mark (text, delivery, kind, sending_ms) values ('of the card', 90, 'message', ${sent}); update delivery set state = 'finished', session = 1, mark = 'of the card', sending_ms = ${sent}, ended_ms = ${sent} where id = 90;
    insert into own_reminder (bot, text, set_ms, due_ms) values (1, 'x', ${sent - 1}, ${sent + 1e9})`);
  await world.reaches(inThreeParts(world), "a");
  await world.advance(4 * part);
  assert.deepEqual(world.goOns(), [], "set before the card");
  world.write(`update own_reminder set set_ms = ${sent}`);
  await world.advance(minute);
  assert.deepEqual([world.goOns().length, world.errors], [1, []]);
});

test("the other bots of the account wait for the limit too, and a limit of one model holds nobody else", async (context) => {
  const world = await team(context);
  await world.asks("a");
  const until = world.clock.now + 3 * part;
  await world.reaches(limited(until), "a");
  assert.deepEqual(world.rows("select agent, until_ms, over_ms from agent_limit"), [["claude", until, null]]);
  world.fromUser("hello", 2);
  await world.look(2);
  await world.advance(part);
  assert.equal(world.sent(), 1);

  const ofModel = await team(context);
  await ofModel.asks("a");
  await ofModel.reaches(limited(ofModel.clock.now + 3 * part, "opus"), "a");
  assert.deepEqual(ofModel.rows("select since_ms, until_ms from agent_limit"), [[null, null]]);
  ofModel.fromUser("hello", 2);
  await ofModel.look(2);
  assert.equal(ofModel.sent(), 2);
  await ofModel.advance(4 * part);
  assert.equal(ofModel.sent(), 3);
});

test("without an hour the message goes after 3 minutes, and after a sleep the 3 minutes begin when the computer wakes", async (context) => {
  const world = await team(context);
  await world.asks("a");
  await world.reaches(limited(null), "a");
  await world.advance(2 * minute);
  assert.equal(world.sent(), 1);
  await world.advance(minute);
  assert.equal(world.sent(), 2);

  const asleep = await team(context);
  await asleep.asks("a");
  await asleep.reaches(inThreeParts(asleep), "a");
  asleep.clock.now += 9 * part;
  asleep.awake.since = asleep.clock.now;
  await asleep.advance(2 * minute);
  assert.equal(asleep.sent(), 1);
  await asleep.advance(2 * minute);
  assert.equal(asleep.sent(), 2);
});

test("a later turn that failed for another reason sends nothing", async (context) => {
  const world = await team(context);
  await world.asks("a");
  await world.reaches(failed(true), "a");
  await world.advance(4 * part);
  assert.deepEqual([world.sent(), world.open()], [1, []]);
});

test("another turn that the limit stops too keeps the wait, and one message goes for both", async (context) => {
  for (const [other, entersRoom] of [["x", true], ["b", false]] as const) {
    const world = await team(context);
    await world.asksInRoom("a");
    if (!entersRoom) await world.asksInRoom("b");
    const before = world.sent();
    const end = inThreeParts(world);
    await world.reaches(end, "a");
    await world.reaches(end, other);
    assert.deepEqual(world.open(), entersRoom ? ["a"] : ["a", "b"]);
    await world.advance(4 * part);
    assert.equal(world.sent(), before + 1);
    await world.answers("Passed");
    await world.advance(part);
    assert.deepEqual([world.sent(), world.inRoom().includes("Passed"), world.texts().at(-1), world.open()], [before + 1, entersRoom, "Passed", []]);
  }
});

test("a message that left the queue while the conversation was read keeps the wait of the room", async (context) => {
  const world = await team(context);
  await world.asksInRoom("a");
  await world.reaches(inThreeParts(world), "a");
  await world.advance(4 * part);
  assert.equal(world.sent(), 2);
  world.team().laterTexts.settle({ delivery: 1, ended: ["a"], later: null }, world.clock.now);
  assert.deepEqual(world.open(), ["a"]);
  await world.answers("Passed");
  assert.deepEqual([world.inRoom(), world.open()], [["Started", "Passed"], []]);
});

test("the queue never sends the message to go on in another conversation", async (context) => {
  const world = await team(context);
  await world.asks("a");
  await world.reaches(inThreeParts(world), "a");
  world.team().queue.pause(world.clock.now);
  await world.advance(4 * part);
  world.write("update session set conversation = 'new' where bot = 1");
  world.team().queue.endPause(world.clock.now);
  await world.look(1);
  assert.deepEqual([world.sent(), world.goOns(), world.open()], [1, ["cancelled"], []]);
});

// The turn that goes on after the limit is cut by a crash, and the bot opens again in the same conversation.
async function cutAfterLimit(context: TestContext, ask: "asks" | "asksInRoom" = "asksInRoom") {
  const world = await team(context);
  await world[ask]("a");
  await world.reaches(inThreeParts(world), "a");
  await world.advance(4 * part);
  world.receives(1);
  await world.look(1);
  const crash = async () => {
    const session = Number(world.rows("select id from session where bot = 1 and ended_ms is null").flat()[0]);
    world.terminals.finish(world.terminalOf(1), { reason: "serverDied", exitCode: null });
    world.team().sessions.end(session, world.clock.now, null, true);
    world.clock.now += 1000;
    world.openBot(1);
    await world.look(1);
  };
  await crash();
  const page = () => createCrashes({
    store: world.team().crashes, runs: createRuns(world.team().board, () => world.clock.now, () => null, "/t/bin/guild"), boardRevision: () => world.team().boardPage.revision(), onChange: () => undefined, now: () => world.clock.now,
  });
  const click = () => page().open().flatMap(({ id, turns }) => page().goOn(id, turns.map(({ delivery }) => delivery)));
  const cutTexts = () => world.terminals.sent.filter(({ text }) => text.includes("Your turn on one message was cut")).length;
  return { ...world, crash, page, click, cutTexts };
}

test("after a crash cuts the turn that goes on, the text enters the room once, with its call, also after two clicks, a restart and another crash", async (context) => {
  for (const again of ["", "restart", "crash"]) {
    const world = await cutAfterLimit(context);
    assert.deepEqual([world.click(), world.click(), world.open()], [[2], [], ["a"]]);
    await world.look(1);
    if (again === "restart") {
      // The message in doubt is proved after the restart.
      world.receives(1);
      await world.restart();
    }
    if (again === "crash") {
      world.receives(1);
      await world.look(1);
      await world.crash();
      assert.deepEqual([world.open(), world.click().length, world.open()], [[], 1, ["a"]]);
      await world.look(1);
    }
    await world.advance(30_000);
    if (again === "restart") {
      world.tell(1, reply("Passed, @bay look"), complete);
      world.status(1, "done");
      await world.look(1);
      await world.advance(3000);
    } else await world.answers("Passed, @bay look");
    await world.advance(part);
    assert.deepEqual([world.inRoom(), world.texts(), world.open(), world.errors], [["Started", "Passed, @bay look"], ["Started", "Passed, @bay look"], [], []], again);
    assert.deepEqual(world.rows("select count(*) from delivery where bot = 2"), [[1]], again);
  }
});

test("the text to go on after a crash isn't cancelled while it waits", async (context) => {
  for (const restarts of [false, true]) {
    const world = await cutAfterLimit(context);
    world.team().queue.pause(world.clock.now);
    assert.deepEqual(world.click(), [2]);
    await world.look(1);
    await world.advance(part);
    if (restarts) await world.restart();
    await world.advance(part);
    assert.deepEqual([world.states().at(-1), world.open(), world.cutTexts()], ["waiting", ["a"], 0]);
    assert.deepEqual(world.team().queue.atLimit(), [], "the limit is over");
    world.team().queue.endPause(world.clock.now);
    await world.look(1);
    await world.advance(30_000);
    assert.equal(world.cutTexts(), 1);
    await world.answers("Passed");
    assert.deepEqual([world.inRoom(), world.open()], [["Started", "Passed"], []]);
  }
});

test("without a click, or after the user closes the line, the room gets nothing and no work waits", async (context) => {
  for (const closes of [false, true]) {
    const world = await cutAfterLimit(context);
    if (closes) assert.equal(world.page().close(1), "closed");
    await world.advance(9 * part);
    assert.deepEqual([closes && world.click(), world.inRoom(), world.open(), world.cutTexts()], [closes && [], ["Started"], [], 0]);
  }
});

test("in a direct message, the answer after a crash is an ordinary one", async (context) => {
  const world = await cutAfterLimit(context, "asks");
  assert.deepEqual(world.click(), [2]);
  await world.look(1);
  await world.advance(30_000);
  await world.answers("Passed");
  await world.advance(part);
  assert.deepEqual([world.texts(), world.open(), world.cutTexts(), world.errors], [["I will tell you", "Passed"], [], 1, []]);
});

test("the text to go on after a crash, sent again by the user, still goes out and enters the room", async (context) => {
  const world = await cutAfterLimit(context);
  world.click();
  await world.look(1);
  await world.advance(30_000);
  const [doubted] = world.rows("select id from delivery where state = 'unconfirmed'").flat();
  world.team().queue.pause(world.clock.now);
  world.team().queue.change(Number(doubted), (saved, time) => afterEvent(saved, { kind: "sentAgain", isKnown: false }, time), world.clock.now);
  await world.advance(part);
  assert.deepEqual([world.states().at(-1), world.open()], ["waiting", ["a"]]);
  world.write("update session set held = null where bot = 1");
  world.team().queue.endPause(world.clock.now);
  await world.look(1);
  await world.advance(5000);
  assert.equal(world.cutTexts(), 2);
  await world.answers("Passed");
  assert.deepEqual([world.inRoom(), world.open()], [["Started", "Passed"], []]);
});

test("in another conversation, the text to go on after a crash still goes out, and its answer doesn't enter the room", async (context) => {
  const world = await cutAfterLimit(context);
  world.team().queue.pause(world.clock.now);
  world.click();
  world.write("update session set conversation = 'new' where bot = 1 and ended_ms is null");
  world.team().queue.endPause(world.clock.now);
  await world.look(1);
  await world.advance(5000);
  assert.deepEqual([world.cutTexts(), world.open(), world.states().includes("cancelled"), world.inRoom()], [1, [], false, ["Started"]]);
});

test("the text to go on after a crash doesn't hold the folder of a bot that is off", async (context) => {
  const world = await cutAfterLimit(context);
  world.team().queue.pause(world.clock.now);
  world.click();
  world.write(`update bot set is_on = 0 where id = 1; update session set ended_ms = ${world.clock.now} where bot = 1 and ended_ms is null`);
  await world.advance(part);
  assert.deepEqual([world.states().at(-1), world.open()], ["waiting", ["a"]]);
  assert.notEqual(world.team().botFolders.look({ bot: 1, folder: world.placeOf(1), reusesFolder: false }).kind, "turnBeingRead");
});
