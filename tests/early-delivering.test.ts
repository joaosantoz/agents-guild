import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { teamRoutes } from "../server/http/team.ts";
import { longestEarlyText } from "../server/core/team/early-delivering.ts";
import { boxWithText, complete, deliveringWorld, failed, interrupted } from "./delivering-world.ts";

const minute = 60_000;
const menu = "Which color?\n❯ 1. Red\nEnter to confirm · Esc to cancel";

type World = Awaited<ReturnType<typeof deliveringWorld>>;

// Bot 1 works on the message "first", with the choice of the project turned on.
async function working(context: TestContext, { isOn = true } = {}) {
  const world = await deliveringWorld(context);
  if (isOn) world.team().store.setSendsDuringWork(1, true);
  world.fromUser("first", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  assert.deepEqual(world.states(), ["arrived"]);
  const textOf = (index = -1) => world.terminals.sent.at(index)?.text ?? "";
  const markOf = (index = -1) => /id="(m\d+)"/.exec(textOf(index))?.[1] ?? assert.fail("nothing was sent");
  return {
    ...world, textOf, markOf,
    send: async (text = "second") => {
      world.fromUser(text, 1);
      await world.look(1);
    },
    sentDuring: () => world.terminals.sent.filter(({ onlyIfWorking }) => onlyIfWorking).length,
    enters: () => world.tell(1, { kind: "received", text: textOf(), enteredTurn: true }),
    ends: async (...entries: Parameters<World["tell"]>[1][]) => {
      world.tell(1, ...(entries.length ? entries : [{ kind: "reply", text: "answer" } as const, complete]));
      world.status(1, "done");
      await world.look(1);
      await world.advance(3000);
    },
    outcomes: () => world.rows("select outcome from early_try order by sending_ms").flat(),
  };
}

test("a message of the user goes at once to a bot that works, and ends with the turn that it entered", async (context) => {
  const world = await working(context);
  await world.send();
  assert.deepEqual(world.terminals.sent.slice(1), [{ to: "t1", text: `<guild id="${world.markOf()}" from="user">\nsecond\n</guild>`, onlyIfIdle: false, onlyIfWorking: true }]);
  assert.deepEqual(world.queue().view().bots[0]?.deliveries.map(({ duringWork, waysOut }) => [duringWork, waysOut]), [[undefined, []], [{ enteredAtMilliseconds: null }, []]]);
  world.enters();
  await world.advance(2000);
  assert.equal(world.queue().view().bots[0]?.deliveries[1]?.duringWork?.enteredAtMilliseconds, world.clock.now);
  await world.ends();
  assert.deepEqual([world.states(), world.outcomes(), world.terminals.sent.length, world.errors], [["finished", "finished"], ["entered"], 2, []]);
});

test("with the choice off, the message waits for the end of the turn, and nothing more is read", async (context) => {
  const world = await working(context, { isOn: false });
  await world.send();
  await world.advance(minute);
  assert.deepEqual([world.terminals.sent.length, world.terminals.screensRead, world.early.looks, world.states()], [1, 0, 0, ["arrived", "waiting"]]);
  await world.ends();
  assert.deepEqual([world.terminals.sent.length, world.sentDuring(), world.states()], [2, 0, ["finished", "sending"]]);
});

// Each one is true before the first reading, and again only when the screen is read, which is the last wait before the send.
const never: Readonly<Record<string, (world: World) => void>> = {
  "a question open in the terminal": ({ status }) => status(1, "blocked"),
  "a question or a permission that only the app knows": ({ early }) => early.asks.add(1),
  "a menu": ({ terminals }) => terminals.screens.set("t1", menu),
  "a screen that can't be read": ({ terminals }) => terminals.screens.set("t1", " "),
  "text typed in the terminal by another way": ({ terminals }) => terminals.screens.set("t1", boxWithText),
  "typed text": ({ typed }) => typed.add("t1"),
  "a key just now": ({ uses }) => uses.set("t1", (uses.get("t1") ?? 0) + 1),
  "a box held after a Stop": ({ write }) => write("update session set held = 'stopped' where bot = 1"),
  "a status that nobody knows": ({ status }) => status(1, "unknown"),
  "a paused team": ({ team, clock }) => team().queue.pause(clock.now),
  "a bot turned off": ({ write }) => write("update bot set is_on = 0 where id = 1"),
  "the choice turned off": ({ team }) => void team().store.setSendsDuringWork(1, false),
};

for (const [what, happens] of Object.entries(never)) {
  test(`nothing is sent during a turn with ${what}`, async (context) => {
    const world = await working(context);
    happens(world);
    await world.send();
    assert.deepEqual([world.sentDuring(), world.outcomes()], [0, []]);
  });

  test(`nothing is sent during a turn when ${what} comes while the screen is read`, async (context) => {
    const world = await working(context);
    let reads = 0;
    world.terminals.onScreen = () => {
      reads += 1;
      happens(world);
    };
    await world.send();
    assert.deepEqual([reads > 0, world.sentDuring(), world.outcomes()], [true, 0, []]);
  });
}

test("nothing is sent when the turn ended and another one began while the screen was read", async (context) => {
  const world = await working(context);
  world.terminals.onScreen = () => world.terminals.change("t1", { turn: 2 });
  await world.send();
  assert.equal(world.sentDuring(), 0);
});

test("nothing is sent during a turn that ended in the conversation, or when only the background works", async (context) => {
  const world = await working(context);
  world.tell(1, complete);
  await world.send();
  assert.equal(world.sentDuring(), 0);
  const other = await working(context);
  other.resting.cached.add(1);
  await other.send();
  assert.equal(other.sentDuring(), 0);
});

test("a message that waited for a question goes after it closes, also when only the app knew it", async (context) => {
  const world = await working(context);
  world.early.asks.add(1);
  await world.send();
  world.early.asks.clear();
  await world.advance(5000);
  assert.equal(world.sentDuring(), 1);
});

test("only a message that the user wrote goes, never one of a bot, of a room, of the app or of a card", async (context) => {
  const world = await working(context);
  world.fromBot(2, 1);
  await world.look(1);
  assert.equal(world.sentDuring(), 0);
  await world.send("mine");
  assert.deepEqual([world.sentDuring(), world.textOf().includes("\nmine\n")], [1, true]);
  for (const change of ["update message set author = 'app' where text = 'second'", "update message set run = 1, run_part = 'card' where text = 'second'", `insert into model_change (bot, request, model, effort, accepts, state, asked_ms, step_ms) values (1, '${"0".repeat(36)}', 'm', 'e', 'wait', 'asking', 1, 1)`, "insert into message_image (message, position, image) select id, 1, 'x' from message where text = 'second'"]) {
    const other = await working(context);
    other.fromUser("second", 1);
    other.write(`pragma foreign_keys = off; ${change}`);
    await other.look(1);
    assert.equal(other.sentDuring(), 0, change);
  }
});

test("a text above the size that was tried waits, also when what the app adds makes it longer", async (context) => {
  const world = await working(context);
  await world.send("x".repeat(longestEarlyText + 1));
  assert.deepEqual([world.sentDuring(), world.terminals.screensRead], [0, 0]);
  const other = await working(context);
  await other.send("x".repeat(longestEarlyText));
  assert.deepEqual([other.sentDuring(), other.outcomes(), other.rows("select count(*) from mark")], [0, [], [[1]]]);
  const last = await working(context);
  await last.send("x".repeat(longestEarlyText - 100));
  assert.equal(last.sentDuring(), 1);
});

test("two messages of the user arrive in their order, one at a time", async (context) => {
  const world = await working(context);
  world.fromUser("second", 1);
  world.fromUser("third", 1);
  await world.look(1);
  assert.deepEqual([world.sentDuring(), world.textOf().includes("\nsecond\n")], [1, true]);
  world.enters();
  await world.advance(minute);
  assert.equal(world.terminals.sent.length, 2, "the third waits while the turn has the second");
  await world.ends();
  assert.deepEqual([world.terminals.sent.length, world.textOf().includes("\nthird\n"), world.states()], [3, true, ["finished", "finished", "sending"]]);
});

test("a message that began the next turn has its own end", async (context) => {
  const world = await working(context);
  await world.send();
  world.early.line.add(world.markOf());
  world.tell(1, { kind: "reply", text: "answer" }, complete, { kind: "received", text: world.textOf() });
  await world.look(1);
  await world.advance(2000);
  assert.deepEqual(world.states(), ["arrived", "waiting"]);
  await world.ends({ kind: "reply", text: "other answer" }, complete);
  await world.advance(5000);
  assert.deepEqual([world.states(), world.outcomes(), world.terminals.sent.length], [["finished", "finished"], ["began a turn"], 2]);
});

test("a refused send leaves the message in the queue, and it goes again later", async (context) => {
  const world = await working(context);
  world.terminals.onSend = async () => ({ kind: "refused", reason: "notWorking" });
  await world.send();
  assert.deepEqual([world.states(), world.reasons(), world.outcomes()], [["arrived", "waiting"], [null, "the turn had ended"], ["refused"]]);
  world.terminals.onSend = async () => ({ kind: "started" });
  await world.advance(4000);
  assert.equal(world.sentDuring(), 1);
  await world.advance(2000);
  assert.deepEqual([world.sentDuring(), world.outcomes()], [2, ["refused", null]]);
});

test("a send without an answer of hc is in doubt after the turn, isn't repeated, and closes the way for this session", async (context) => {
  const world = await working(context);
  world.terminals.onSend = async () => ({ kind: "unconfirmed", ending: { kind: "timeLimit" } });
  await world.send();
  await world.ends();
  assert.deepEqual(world.states(), ["finished", "waiting"]);
  await world.advance(20_000);
  assert.deepEqual([world.states(), world.reasons()[1], world.outcomes(), world.terminals.sent.length], [["finished", "unconfirmed"], "no proof that it arrived", ["not known"], 2]);
  assert.equal(world.team().queue.isEarlyClosed(1), true);
  assert.equal(world.rows("select count(*) from unproved_send").flat()[0], 1);
});

test("a send that throws keeps the try, and the conversation says what happened", async (context) => {
  const world = await working(context);
  world.terminals.onSend = async () => Promise.reject(new Error("no answer"));
  await world.send();
  assert.deepEqual([world.errors.length, world.outcomes()], [1, [null]]);
  world.enters();
  await world.advance(10_000);
  await world.ends();
  assert.deepEqual([world.states(), world.sentDuring()], [["finished", "finished"], 1]);
});

const turnedOff = (world: Awaited<ReturnType<typeof working>>, isListed: boolean) => {
  if (isListed) world.terminals.change("t1", { isLive: false, end: { reason: "killed", exitCode: null } });
  else world.terminals.records = world.terminals.records.filter(({ session }) => session.address.terminal !== "t1");
  world.write("update bot set is_on = 0 where id = 1");
  world.team().sessions.end(1, world.clock.now, null);
};

test("a bot turned off with the message still in the line of the agent gives it back, only with the proof that the agent ended", async (context) => {
  for (const [isListed, states, outcome] of [[true, ["interrupted", "waiting"], "never entered"], [false, ["interrupted", "unconfirmed"], "not known"]] as const) {
    const world = await working(context);
    await world.send();
    world.early.line.add(world.markOf());
    turnedOff(world, isListed);
    await world.look(1);
    await world.advance(3000);
    assert.deepEqual([world.states(), world.outcomes(), world.terminals.sent.length], [states, [outcome], 2]);
  }
});

test("a terminal that hc doesn't find keeps the try open while the session goes on", async (context) => {
  const world = await working(context);
  await world.send();
  world.early.line.add(world.markOf());
  const { read } = world.terminals;
  world.terminals.read = async () => null;
  await world.advance(minute);
  assert.deepEqual(world.outcomes(), [null]);
  world.terminals.read = read;
});

test("a message that stays in the line of an agent that stopped is in doubt after 20 seconds", async (context) => {
  const world = await working(context);
  await world.send();
  world.early.line.add(world.markOf());
  await world.advance(5 * minute);
  assert.deepEqual(world.outcomes(), [null], "a long command only delays it");
  await world.ends();
  await world.advance(30_000);
  assert.deepEqual([world.states(), world.outcomes()], [["finished", "unconfirmed"], ["not known"]]);
});

test("after a restart, an open try is read again, also when its turn already ended", async (context) => {
  const world = await working(context);
  await world.send();
  world.early.line.add(world.markOf());
  await world.stop();
  world.enters();
  world.tell(1, { kind: "reply", text: "answer" }, complete);
  world.status(1, "done");
  await world.start();
  await world.lookAtAll();
  await world.advance(5000);
  assert.deepEqual([world.states(), world.outcomes(), world.terminals.sent.length], [["finished", "finished"], ["entered"], 2]);
  const other = await working(context);
  await other.send();
  other.write("update delivery set state = 'finished', ended_ms = 5 where id = 1");
  await other.stop();
  other.tell(1, { kind: "received", text: other.textOf() });
  await other.start();
  await other.lookAtAll();
  assert.deepEqual([other.states(), other.outcomes()], [["finished", "arrived"], ["began a turn"]]);
});

test("a message that went to another conversation is found there", async (context) => {
  const world = await working(context);
  await world.send();
  world.early.elsewhere.set(world.markOf(), "beganTurn");
  await world.ends();
  await world.advance(3000);
  assert.deepEqual([world.outcomes(), world.states()[1]], [["began a turn"], "arrived"]);
});

test("a conversation that can't be read keeps the try, and one that was deleted leaves the message in doubt", async (context) => {
  const world = await working(context);
  await world.send();
  world.early.fails = true;
  await world.ends();
  await world.advance(minute);
  assert.deepEqual(world.outcomes(), [null]);
  world.early.isDeleted = true;
  await world.advance(3 * minute);
  assert.deepEqual([world.outcomes(), world.states()], [["not known"], ["finished", "unconfirmed"]]);
});

test("a Stop ends only the turn that was open", async (context) => {
  const world = await working(context);
  await world.send();
  world.tell(1, interrupted, { kind: "received", text: world.textOf() });
  await world.look(1);
  await world.ends({ kind: "reply", text: "after the stop" }, complete);
  await world.advance(5000);
  assert.deepEqual([world.states(), world.outcomes()], [["interrupted", "finished"], ["began a turn"]]);
});

test("the choice is of one project, is off at first, and is changed by the page", async (context) => {
  const { team } = await deliveringWorld(context);
  const { store, queue } = team();
  store.createProject({ name: "two", cardPrefix: "TWO" });
  const route = teamRoutes(store as never, {} as never).find(({ pattern }) => pattern === "/api/team/projects/:id/sends-during-work") ?? assert.fail();
  const ask = async (id: string, body: unknown) => (await route.answer({ parameters: { id }, query: new URLSearchParams(), body })).status;
  const choices = () => [...store.projects().map(({ sendsDuringWork }) => sendsDuringWork), queue.sendsDuringWork(1)];
  assert.deepEqual(choices(), [false, false, false]);
  assert.deepEqual([await ask("2", { isOn: true }), choices()], [204, [false, true, false]]);
  assert.deepEqual([await ask("1", { isOn: true }), await ask("2", { isOn: false }), choices()], [204, 204, [true, false, true]]);
  assert.deepEqual([await ask("9", { isOn: true }), await ask("x", { isOn: true }), await ask("1", { isOn: 1 })], [404, 404, 400]);
});

test("a screen that changes during the last look stops the send", async (context) => {
  const world = await working(context);
  let reads = 0;
  world.terminals.onScreen = () => {
    reads += 1;
    if (reads === 2) world.terminals.screens.set("t1", boxWithText);
  };
  await world.send();
  assert.deepEqual([reads, world.sentDuring()], [2, 0]);
});

test("a message that began a turn is found also after the first one was tried again", async (context) => {
  const world = await working(context);
  await world.send();
  const second = world.textOf();
  world.tell(1, failed(true), { kind: "received", text: second });
  await world.look(1);
  world.tell(1, { kind: "reply", text: "second answer" }, complete);
  world.status(1, "done");
  await world.look(1);
  await world.advance(2 * minute);
  assert.equal(world.terminals.sent.length, 3, "the first message was tried again");
  world.receives(1);
  await world.look(1);
  await world.advance(minute);
  await world.ends();
  await world.advance(minute);
  assert.deepEqual([world.outcomes(), world.states()], [["began a turn"], ["finished", "finished"]]);
});

test("a try of a session that is over doesn't wait for a machine that doesn't answer", async (context) => {
  const world = await working(context);
  await world.send();
  world.early.line.add(world.markOf());
  turnedOff(world, true);
  world.terminals.read = async () => Promise.reject(new Error("the machine isn't there"));
  await world.look(1);
  await world.advance(3000);
  assert.deepEqual(world.outcomes(), ["not known"]);
});

test("in another conversation, a message that was in the line isn't given back, also with the proof that the agent ended", async (context) => {
  const world = await working(context);
  await world.send();
  world.early.line.add(world.markOf());
  world.write("update session set conversation = 'elsewhere' where id = 1");
  turnedOff(world, true);
  await world.look(1);
  await world.advance(3000);
  assert.deepEqual([world.outcomes(), world.states()[1]], [["not known"], "unconfirmed"]);
});

test("one transaction ends the turn and the message that entered it, and one in doubt then has its record", async (context) => {
  const world = await working(context);
  await world.send();
  const { queue } = world.team();
  const { change } = queue;
  const after: unknown[] = [];
  Object.assign(queue, { change: (...given: Parameters<typeof change>) => {
    const result = change(...given);
    after.push(world.states());
    return result;
  } });
  world.enters();
  world.tell(1, { kind: "reply", text: "answer" }, complete);
  world.terminals.change("t1", { isLive: false, end: { reason: "killed", exitCode: null } });
  await world.look(1);
  assert.deepEqual(after, [["finished", "finished"]]);
  const other = await working(context);
  await other.send();
  turnedOff(other, true);
  await other.look(1);
  assert.deepEqual([other.outcomes(), other.rows("select count(*) from unproved_send").flat()], [["not known"], [1]]);
});
