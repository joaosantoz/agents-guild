import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { CardWork, LineWork } from "../contract/work.ts";
import { announced, createBoardPage } from "../server/core/team/board-page.ts";
import { createCardWaits } from "../server/core/team/card-waits.ts";
import { checkText, lineText } from "../web/board/check-text.ts";
import { cardKey, checking, failedWith, passed } from "./check-world.ts";
import { complete } from "./delivering-world.ts";

const limitMilliseconds = 600_000;
type WorkOf<Work extends CardWork, Kind> = Work extends unknown ? (Kind extends Work["kind"] ? Work : never) : never;

// What the page reads of cards with a Check, whose command is only pretended.
async function seen(context: TestContext, cards = 1) {
  const world = await checking(context, cards);
  const page = () => {
    const { board, boardPage, works, waits, store } = world.team();
    return createBoardPage({ team: "/t/bin/guild", store: announced(board, () => undefined), works, waits: createCardWaits({ board, store: waits, onChange: () => undefined, now: () => world.clock.now }), viewOf: () => ({ kind: "known", total: 0, keys: [], works: [] }), onMessage: () => undefined, identityOf: world.identityOf, command: { path: "/bin", limitMilliseconds }, pageStore: boardPage, projects: store.projects, botsOf: store.bots, now: () => world.clock.now });
  };
  const work = (number = 1): CardWork | null => page().open(cardKey(number))?.work ?? null;
  const line = (number = 1): LineWork | null => page().list(1, 20)?.lines.find((one) => one.number === number)?.work ?? null;
  const of = <Kind extends CardWork["kind"]>(kind: Kind) => {
    const now = work();
    assert.equal(now?.kind, kind);
    return now as WorkOf<CardWork, Kind>;
  };
  return { ...world, page, work, line, of };
}

test("a Check that waits, runs and passes is told with its command, its times and the result", async (context) => {
  const world = await seen(context);
  const folder = world.placeOf(1);
  world.gives("done", "It works");
  await world.ends(complete);
  const check = { check: 1, command: "npm test" };
  const waiting = world.of("checkWaits");
  assert.deepEqual([waiting.check.check, waiting.check.command, waiting.result, world.line()], [1, "npm test", "It works", { kind: "checkWaits" }]);
  assert.ok(waiting.check.folder.endsWith(folder));
  const before = world.page().revision();
  world.checks().look();
  const { startedAtMilliseconds, ...command } = world.of("checking").check;
  assert.deepEqual([command.check, command.command, startedAtMilliseconds, world.of("checking").limitMilliseconds, world.line()], [check.check, check.command, world.clock.now, limitMilliseconds, { kind: "checking", startedAtMilliseconds }]);
  assert.notEqual(world.page().revision(), before);
  world.begins();
  world.clock.now += 52_000;
  await world.last().end(passed, "ok");
  const done = world.of("donePassed");
  assert.deepEqual([done.check.endedAtMilliseconds - done.check.startedAtMilliseconds, done.check.output, done.check.mayBeOpen, done.result, world.line()], [52_000, "ok", false, "It works", { kind: "donePassed", result: "It works" }]);
});

test("a failure that goes to the bot keeps the state of the bot, and the 4th one is of the user", async (context) => {
  const world = await seen(context);
  await world.done();
  world.begins();
  await world.last().end(failedWith(3), "boom", null);
  const first = world.of("afterFailedCheck");
  assert.deepEqual([first.failures, first.mostFailures, first.now, first.last.ending, first.last.output, first.last.mayBeOpen, world.line()], [1, 4, { kind: "waitsForBot", canCancel: false }, { kind: "exitCode", code: 3 }, "boom", true, { kind: "afterFailedCheck", now: { kind: "waitsForBot" } }]);
  const before = world.page().revision();
  await world.receives();
  assert.deepEqual([world.of("afterFailedCheck").now.kind, world.line()?.kind], ["working", "afterFailedCheck"]);
  assert.notEqual(world.page().revision(), before, "the page is told that the bot received it");
  await world.failsAndReturns(2);
  assert.equal(world.of("afterFailedCheck").failures, 3);
  await world.done();
  await world.last().end({ kind: "signal", signal: 9 });
  const last = world.of("checkFailed");
  assert.deepEqual([last.failures, last.wasRunByUser, last.last.ending, last.result, world.line()], [4, false, { kind: "signal", signal: 9 }, "It works", { kind: "checkFailed" }]);
  world.runAgain();
  await world.last().end({ kind: "timeLimit" });
  assert.deepEqual([world.of("checkFailed").wasRunByUser, world.of("checkFailed").last.ending], [true, { kind: "timeLimit" }]);
});

test("a question after a returned failure is a question, inside the state of the failure", async (context) => {
  const world = await seen(context);
  await world.failsAndReturns(1);
  world.gives("needs user", "Which one?");
  await world.ends(complete);
  const { now } = world.of("afterFailedCheck");
  assert.ok(now.kind === "needsUser" && now.text === "Which one?");
});

test("a Check that was cut, stopped or couldn't run says so, and only one that began can have left something open", async (context) => {
  const world = await seen(context);
  await world.done();
  world.begins();
  await world.last().end({ kind: "cut" }, "", null);
  assert.deepEqual([world.of("checkCut").mayBeOpen, world.line()], [true, { kind: "checkCut" }]);
  world.alive.add(40_001);
  world.runAgain();
  assert.deepEqual([world.of("oldCommandOpen").process, world.line()], [40_001, { kind: "oldCommandOpen" }]);
  world.checks().stopCheck(cardKey(), 1);
  assert.deepEqual([world.of("checkStopped").mayBeOpen, world.of("checkStopped").result], [false, "It works"]);
  world.alive.clear();
  world.runAgain();
  await world.last().end({ kind: "notFound" }, "sh: npm: not found");
  assert.deepEqual(world.of("checkDidNotRun").reason, { kind: "commandNotFound", path: "/bin", output: "sh: npm: not found", mayBeOpen: false });
  world.runAgain();
  await world.last().end({ kind: "notStarted" });
  assert.deepEqual(world.of("checkDidNotRun").reason, { kind: "notStarted" });
});

test("a card that the user takes out of Doing before its Check passes keeps the result, and in Done says that it has no proof", async (context) => {
  const world = await seen(context);
  await world.done();
  world.ask({ kind: "move", place: "done", before: null });
  assert.deepEqual([world.of("doneWithoutCheck").result, world.line()], ["It works", { kind: "doneWithoutCheck" }]);
  world.ask({ kind: "move", place: "todo", before: null });
  assert.equal(world.of("closedByMove").text, "It works");
});

// The user takes the card out of Doing while the bot works, and then the bot says done, so no command runs for that result.
async function doneAway(world: Awaited<ReturnType<typeof seen>>, place: "todo" | "done") {
  world.ask({ kind: "move", place, before: null });
  world.gives("done", "Now it works");
  await world.ends(complete);
  world.checks().look();
}

test("a done given out of Doing after a returned failure has the new result, and not the old failure", async (context) => {
  const inDone = await seen(context);
  await inDone.failsAndReturns(1);
  await doneAway(inDone, "done");
  assert.deepEqual([inDone.of("doneWithoutCheck").result, inDone.line()], ["Now it works", { kind: "doneWithoutCheck" }]);
  const inTodo = await seen(context);
  await inTodo.failsAndReturns(1);
  await doneAway(inTodo, "todo");
  assert.deepEqual([inTodo.of("done").result, inTodo.line(), inTodo.checkStates().length], ["Now it works", { kind: "done", result: "Now it works" }, 1]);
});

test("a done given out of Doing before any command ran is marked in Done too", async (context) => {
  const inDone = await seen(context);
  await doneAway(inDone, "done");
  assert.equal(inDone.of("doneWithoutCheck").result, "Now it works");
  const inTodo = await seen(context);
  await doneAway(inTodo, "todo");
  assert.equal(inTodo.of("done").result, "Now it works");
});

test("a card with a Check that never ran is marked in Done, only in its line", async (context) => {
  const world = await seen(context);
  const { board } = world.team();
  world.write("update delivery set state = 'cancelled', ended_ms = 1; update card_run set state = 'cancelled', reason = 'cancelled by the user', ended_by = 'user', ended_ms = 1, after_change = 1, step = 1");
  assert.equal(world.line(), null);
  world.ask({ kind: "move", place: "done", before: null });
  assert.deepEqual([world.work(), world.line()], [null, { kind: "doneWithoutCheck" }]);
  world.saveCheck(null);
  assert.deepEqual([board.check(cardKey()), world.line()], [null, null]);
});

test("the page has a text for each state of a Check, and none for the others", async (context) => {
  const world = await seen(context);
  const shown = () => [lineText(world.line(), world.clock.now)?.text ?? null, checkText(world.work(), world.clock.now)?.title ?? null];
  assert.deepEqual(shown(), [null, null], "the bot works");
  await world.done();
  assert.deepEqual(shown(), ["Checking · under 1 min", "Checking"]);
  await world.last().end(failedWith(1), "boom");
  assert.deepEqual(shown(), ["Check failed, waits for the bot", "The Check failed once."]);
  await world.receives();
  assert.equal(shown()[0], null);
  await world.failsAndReturns(3);
  const failed = checkText(world.work(), world.clock.now);
  assert.deepEqual([lineText(world.line(), 1), failed?.tone, failed?.output, failed?.command, failed?.notes[0]], [{ text: "Check failed", tone: "error" }, "error", "failure 3", "npm test", "The last time, the command ended with 1, after 0 s. maple received the first 3 failures."]);
});

test("each state that needs the user has its line in the color of a problem", () => {
  const texts = (["checkFailed", "checkCut", "checkStopped", "checkDidNotRun"] as const).map((kind) => lineText({ kind }, 1));
  assert.deepEqual(texts.map((one) => one?.text), ["Check failed", "Check interrupted", "Check stopped", "Check didn't run"]);
  assert.ok(texts.every((one) => one?.tone === "error"));
  assert.deepEqual([lineText({ kind: "doneWithoutCheck" }, 1)?.tone, lineText({ kind: "checkWaits" }, 1)?.text, lineText({ kind: "needsUser" }, 1)], ["review", "Waits for another Check", null]);
});
