import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createClaude } from "../server/adapters/claude/agent.ts";
import type { SendReport } from "../server/core/ports/terminals.ts";
import { complete, deliveringWorld, interrupted } from "./delivering-world.ts";

const rule = "─".repeat(60);
const screenWith = (box: string, below = "  ⏸ manual mode on · ? for shortcuts") => `❯ TOOL please\n\n  ⎿  Interrupted · What should Claude do instead?\n\n${rule}\n❯\u00a0${box}\n${rule}\n${below}\n`;
const empty = screenWith("");
const menu = `${empty}\n  Do you want to go on?\n  ❯ 1. Yes\n    2. No\n\n  enter to confirm · esc to cancel`;
const { hasEmptyBox = () => assert.fail() } = createClaude(["claude"]);

async function stopped(context: TestContext, screen: string | null) {
  const world = await deliveringWorld(context, ["maple", "biscuit"]);
  const { terminals, clock } = world;
  world.fromUser("first", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  world.tell(1, interrupted);
  world.status(1, "idle");
  await world.look(1);
  await world.advance(60_000);
  assert.deepEqual([world.states(), world.held(1), terminals.sent.length], [["interrupted"], "stopped", 1]);
  const show = (text: string | null) => {
    terminals.onScreen = () => {
      if (text === null) throw new Error("hc didn't answer");
    };
    terminals.screens.set(world.terminalOf(1), text ?? "");
  };
  show(screen);
  terminals.screensRead = 0;
  const later = () => terminals.sent.slice(1).map(({ text }) => text.split("\n").find((line) => /next|other/.test(line))?.trim());
  const next = async () => {
    world.fromUser("next", 1);
    await world.look(1);
  };
  // What happens during one of the readings of the screen, counted from 1.
  const during = (reading: number, run: () => void) => {
    terminals.onScreen = () => {
      if (terminals.screensRead === reading) run();
    };
  };
  return { ...world, show, later, next, during, clock, released: () => world.rows("select released_box from mark where released_box is not null") };
}

const reason = "seen empty after a stop";

test("the box is empty only as one row without text between the last two lines of the screen", () => {
  assert.deepEqual([empty, screenWith("", ""), screenWith("", "  ⏵⏵ accept edits on\n  2 tasks")].map(hasEmptyBox), [true, true, true]);
  const texts = ["TOOL please", "[Pasted text #2 +39 lines]", "[Image #1] look at this", "draft of the user", "draft\n  of two rows", "\n\n", "\n", 'Try "fix the tests"'];
  assert.deepEqual(texts.map((text) => hasEmptyBox(screenWith(text))), texts.map(() => false));
  const others = ["", "❯", `${rule}\n❯\n`, empty.replace("❯\u00a0", "!\u00a0"), screenWith("", "❯ 1. Yes"), `❯\n${rule}`, empty.replace(rule, "───"), `${empty}\n${rule}\n Select a model\n`];
  assert.deepEqual(others.map(hasEmptyBox), others.map(() => false));
});

test("the next message of the user goes once after a Stop, with the box seen empty twice, and its reason is saved", async (context) => {
  const { next, later, advance, terminals, states, held, released, receives, look, clock } = await stopped(context, empty);
  await next();
  assert.deepEqual([later(), terminals.screensRead, held(1)], [[], 1, "stopped"]);
  await advance(999);
  assert.deepEqual([later(), terminals.screensRead], [[], 1]);
  const before = clock.now;
  await advance(1);
  assert.deepEqual([later(), terminals.screensRead, held(1), released(), clock.now - before], [["next"], 2, null, [[reason]], 1]);
  assert.equal(terminals.sent.at(-1)?.onlyIfIdle, true);
  receives(1);
  await look(1);
  await advance(60_000);
  assert.deepEqual([states(), later().length, terminals.screensRead], [["interrupted", "arrived"], 1, 2]);
});

test("a box with text, a menu or a screen that can't be read holds the message, and is read once", async (context) => {
  for (const screen of [screenWith("first"), screenWith("[Pasted text #2 +39 lines]"), screenWith("[Image #1] first"), screenWith("draft of the user"), screenWith("\n\n"), menu, "", null]) {
    const { next, later, advance, terminals, states, held, released } = await stopped(context, screen);
    await next();
    await advance(120_000);
    assert.deepEqual([later(), states(), held(1), released(), terminals.screensRead], [[], ["interrupted", "waiting"], "stopped", [], 1], String(screen));
  }
});

test("a box that has text in the second reading holds the message", async (context) => {
  for (const second of [screenWith("first"), menu, null]) {
    const { next, later, advance, show, terminals, held } = await stopped(context, empty);
    await next();
    show(second);
    await advance(120_000);
    assert.deepEqual([later(), held(1), terminals.screensRead], [[], "stopped", 2], String(second));
  }
});

test("a new message looks at the box again, and the user can still say that it is empty", async (context) => {
  const { next, later, advance, show, fromUser, look, queue, held, released } = await stopped(context, screenWith("draft"));
  await next();
  await advance(10_000);
  show(empty);
  fromUser("other", 1);
  await look(1);
  await advance(1000);
  assert.deepEqual([later(), held(1)], [["next"], null]);

  const asks = await stopped(context, screenWith("draft"));
  await asks.next();
  const box = asks.queue().view().bots.find(({ bot }) => bot === 1)?.box ?? assert.fail();
  assert.equal(asks.queue().emptyBox(1, box), "emptied");
  await asks.settle();
  assert.deepEqual([asks.later(), asks.held(1), asks.released()], [["next"], null, []]);
  assert.equal(queue().view().bots.find(({ bot }) => bot === 1)?.box, null);
  assert.equal(released().length, 1);
});

test("only a message of the user begins a stopped bot again", async (context) => {
  const { fromBot, look, advance, later, terminals, next, held } = await stopped(context, empty);
  fromBot(2, 1, "other");
  await look(1);
  await advance(60_000);
  assert.deepEqual([later(), terminals.screensRead, held(1)], [[], 0, "stopped"]);
  await next();
  await advance(1000);
  assert.deepEqual(later(), ["next"]);
});

test("messages of bots wait behind a Stop also after a restart, and the one of the user goes before them", async (context) => {
  const { fromBot, fromUser, stop, start, lookAtAll, look, advance, later, terminals, receives, tell, status } = await stopped(context, empty);
  fromBot(2, 1, "other");
  await stop();
  await start();
  await lookAtAll();
  await advance(60_000);
  assert.deepEqual([later(), terminals.screensRead], [[], 0]);
  fromUser("next", 1);
  await look(1);
  await advance(1000);
  assert.deepEqual(later(), ["next"]);
  receives(1);
  await look(1);
  tell(1, complete);
  status(1, "idle");
  await look(1);
  await advance(5000);
  assert.deepEqual([later(), terminals.screensRead], [["next", "other"], 2]);
});

test("the message to go on after a crash doesn't begin a stopped bot again", async (context) => {
  const { write, next, advance, later, terminals } = await stopped(context, empty);
  write("create trigger goes_on after insert on delivery begin update delivery set continues = 1 where id = new.id; end");
  await next();
  await advance(60_000);
  assert.deepEqual([later(), terminals.screensRead], [[], 0]);
});

test("a message that the user cancels between the readings, or during the second one, leaves the session held", async (context) => {
  for (const isDuring of [false, true]) {
    const { next, fromBot, queue, during, advance, look, later, held } = await stopped(context, empty);
    fromBot(2, 1, "other");
    const cancel = () => assert.equal(queue().cancel(3), true);
    if (isDuring) during(2, cancel);
    await next();
    if (!isDuring) cancel();
    await look(1);
    await advance(60_000);
    assert.deepEqual([later(), held(1)], [[], "stopped"], String(isDuring));
  }
});

test("the first reading waits 1 second after the agent is idle", async (context) => {
  const { fromUser, status, look, advance, later, terminals } = await stopped(context, empty);
  status(1, "working");
  await look(1);
  fromUser("next", 1);
  status(1, "idle");
  await look(1);
  await advance(999);
  assert.equal(terminals.screensRead, 0);
  await advance(1);
  assert.deepEqual([later(), terminals.screensRead], [[], 1]);
  await advance(1000);
  assert.deepEqual([later(), terminals.screensRead], [["next"], 2]);
});

test("a bot that no Stop holds, and a stopped one without a message, don't have their screens read", async (context) => {
  const { advance, look, fromUser, terminals } = await stopped(context, empty);
  await look(1, 2);
  fromUser("other", 2);
  await look(2);
  await advance(60_000);
  assert.deepEqual([terminals.sent.length, terminals.screensRead], [2, 0]);
});

test("typed text, another state, a pause or a doubt keeps the box without a reading", async (context) => {
  const typed = await stopped(context, empty);
  typed.typed.add(typed.terminalOf(1));
  const ready = await stopped(context, empty);
  ready.status(1, "done");
  const paused = await stopped(context, empty);
  paused.team().queue.pause(paused.clock.now);
  const doubted = await stopped(context, empty);
  doubted.write("update session set held = 'unconfirmed message' where bot = 1");
  for (const world of [typed, ready, paused, doubted]) {
    await world.next();
    await world.advance(60_000);
    assert.deepEqual([world.later(), world.terminals.screensRead], [[], 0]);
  }
});

test("a key, a new Stop or a turn between the two readings begins them again", async (context) => {
  for (const reading of [1, 2]) {
    const { next, later, advance, during, uses, terminalOf, terminals, held } = await stopped(context, empty);
    during(reading, () => uses.set(terminalOf(1), reading));
    await next();
    await advance(1000);
    assert.deepEqual([later(), held(1)], [[], "stopped"], `reading ${reading}`);
    await advance(20_000);
    assert.deepEqual([later(), terminals.screensRead > 2], [["next"], true], `reading ${reading}`);
  }
  for (const isSeen of [true, false]) {
    const { next, later, advance, status, terminals, look } = await stopped(context, empty);
    await next();
    await advance(500);
    status(1, "working");
    if (isSeen) await look(1);
    status(1, "idle");
    await look(1);
    await advance(1999);
    assert.deepEqual([later(), terminals.screensRead], [[], 2], String(isSeen));
    await advance(1);
    assert.deepEqual([later(), terminals.screensRead], [["next"], 3], String(isSeen));
  }
});

test("one message goes when the user says that the box is empty during a reading", async (context) => {
  for (const reading of [1, 2]) {
    const { next, later, advance, during, queue, held } = await stopped(context, empty);
    during(reading, () => assert.equal(queue().emptyBox(1, queue().view().bots.find(({ bot }) => bot === 1)?.box ?? assert.fail()), "emptied"));
    await next();
    await advance(5000);
    assert.deepEqual([later(), held(1)], [["next"], null], `reading ${reading}`);
  }
});

test("a send that hc refuses because a turn began holds the session again", async (context) => {
  const { next, later, advance, terminals, states, held, status, look, team, clock } = await stopped(context, empty);
  terminals.onSend = async (): Promise<SendReport> => {
    assert.equal(held(1), null);
    status(1, "working");
    return { kind: "refused", reason: "notIdle" };
  };
  await next();
  await advance(60_000);
  assert.deepEqual([later().length, states(), held(1), team().inbox.troubles(clock.now).ended.length], [1, ["interrupted", "waiting"], "stopped", 1]);
  terminals.onSend = async (): Promise<SendReport> => ({ kind: "started" });
  status(1, "idle");
  await look(1);
  await advance(2000);
  assert.deepEqual([later().length, held(1), team().inbox.troubles(clock.now).ended.length], [2, null, 0]);
});

test("a refused send with the agent still idle is tried again from the first reading", async (context) => {
  const { next, later, advance, terminals, held } = await stopped(context, empty);
  terminals.onSend = async (): Promise<SendReport> => ({ kind: "refused", reason: "notIdle" });
  await next();
  await advance(1000);
  assert.deepEqual([later().length, held(1), terminals.screensRead], [1, "stopped", 2]);
  terminals.onSend = async (): Promise<SendReport> => ({ kind: "started" });
  await advance(4999);
  assert.equal(terminals.screensRead, 2);
  await advance(1001);
  assert.deepEqual([later().length, held(1), terminals.screensRead], [2, null, 4]);
});

test("a restart reads the box again, and one after the release never sends the message twice", async (context) => {
  const first = await stopped(context, empty);
  await first.next();
  await first.stop();
  await first.start();
  await first.lookAtAll();
  assert.deepEqual(first.later(), []);
  await first.advance(1000);
  assert.deepEqual([first.later(), first.terminals.screensRead], [["next"], 3]);

  const second = await stopped(context, empty);
  const answer = Promise.withResolvers<SendReport>();
  second.terminals.onSend = () => answer.promise;
  await second.next();
  await second.advance(1000);
  const ended = second.stop();
  answer.reject(new Error("the server stopped"));
  await ended;
  await second.start();
  await second.lookAtAll();
  await second.advance(60_000);
  assert.deepEqual([second.later(), second.states(), second.released()], [["next"], ["interrupted", "unconfirmed"], [[reason]]]);
});

test("spaces that were left in the box go before the message, and it is still found by its mark", async (context) => {
  const { next, advance, terminals, tell, status, look, states } = await stopped(context, empty);
  await next();
  await advance(1000);
  tell(1, { kind: "received", text: `     ${terminals.sent.at(-1)?.text ?? assert.fail()}` });
  status(1, "working");
  await look(1);
  assert.deepEqual(states(), ["interrupted", "arrived"]);
});

test("an agent without a proof of the empty box asks after each Stop", async (context) => {
  const { hasEmptyBox: _proof, ...agent } = createClaude(["claude"]);
  const world = await deliveringWorld(context, ["maple"], undefined, agent);
  world.write("update session set held = 'stopped' where bot = 1");
  world.fromUser("next", 1);
  await world.look(1);
  await world.advance(60_000);
  assert.deepEqual([world.terminals.sent.length, world.terminals.screensRead], [0, 0]);
});
