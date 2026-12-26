import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { createBoard } from "../server/core/team/board.ts";
import { createBoardCommand } from "../server/core/team/board-command.ts";
import { boardText } from "../server/command/board-words.ts";
import { createReminderClock } from "../server/core/team/own-reminders.ts";
import { goesOnAlone, graceForReminders, isTimeToRemind, longestWorkWait, surelyWorks } from "../server/core/team/reminders.ts";
import { workOf } from "../server/core/team/run-work.ts";
import { began, reply, started, toTodo, type World } from "./card-world.ts";
import { complete, failed, interrupted } from "./delivering-world.ts";

const parts = (world: World) => world.rows("select run_part from message where run = 1 order by id").flat();
const quiet = 26_000;
const works = (startedAtMilliseconds: number, total = 1) => ({ kind: "known", total, works: [{ kind: "command", name: "x", startedAtMilliseconds }], keys: [] }) as const;

async function endedOnce(...words: Parameters<typeof started>): Promise<World> {
  const world = await started(words[0], words[1], { ...words[2], reminds: true });
  await world.ends(reply("I stopped"), complete);
  return world;
}

async function receivesNext(world: World) {
  await world.look(1);
  world.receives(1);
  await world.look(1);
}

async function endedTwice(...words: Parameters<typeof started>): Promise<World> {
  const world = await endedOnce(...words);
  await world.advance(quiet);
  await receivesNext(world);
  await world.ends(complete);
  await world.advance(quiet);
  return world;
}

test("a bot that ends without a result gets one reminder after 20 s, with the commands of the result", async (context) => {
  const world = await endedOnce(context);
  assert.deepEqual(parts(world), ["card"], "it may begin another turn");
  await world.advance(quiet);
  assert.deepEqual([parts(world), world.state(), world.place()], [["card", "reminder"], "open", "doing"]);
  await world.look(1);
  assert.match(world.terminals.sent.at(-1)?.text ?? "", /without a result for ONE-1, .*\n\/t\/bin\/guild card result ONE-1 --run 1 done /s);
  await world.advance(quiet);
  assert.deepEqual(parts(world), ["card", "reminder"], "it is on its way");
  world.receives(1);
  await world.look(1);
  world.gives("done");
  await world.ends(complete);
  assert.deepEqual([world.state(), world.place(), world.errors], ["done", "done", []]);
});

test("a second end without a result asks the user, keeps the run open, and a late result still counts", async (context) => {
  const world = await endedTwice(context);
  const [question] = world.questions();
  assert.deepEqual([world.state(), world.place(), question?.text, question?.sinceMilliseconds], ["needs user", "doing", null, world.rows("select asked_ms from card_run").flat()[0]]);
  await world.advance(longestWorkWait * 2);
  assert.deepEqual([parts(world), world.questions()], [["card", "reminder"], [question]]);
  world.goesOn(began);
  world.gives("done");
  await world.ends(complete);
  assert.deepEqual([world.state(), world.place(), world.questions()], ["done", "done", []]);
});

test("the answer of the user after two ends goes without a question, and brings a new reminder and a new question", async (context) => {
  const world = await endedTwice(context);
  const older = world.questions()[0]?.question ?? assert.fail();
  assert.equal(world.answer("Go on").kind, "answered");
  await receivesNext(world);
  assert.match(world.terminals.sent.at(-1)?.text ?? "", /You ended twice without a result for ONE-1, and the user answered\.\n<card-answer from="user">\nGo on\n<\/card-answer>/);
  await world.ends(complete);
  await world.advance(quiet);
  assert.deepEqual(parts(world), ["card", "reminder", "answer", "reminder"]);
  await receivesNext(world);
  await world.ends(complete);
  await world.advance(quiet);
  assert.equal(world.state(), "needs user");
  assert.equal(world.answer("x", { question: older }).kind, "questionClosed");
  assert.equal(world.answer("x").kind, "answered");
});

test("after the reminder, the user isn't asked while the bot works or while a work that it started runs", async (context) => {
  const world = await endedOnce(context);
  await world.advance(quiet);
  await receivesNext(world);
  world.works.startedAtMilliseconds = world.clock.now;
  world.works.running.set(1, ["tests"]);
  await world.ends(complete);
  await world.advance(longestWorkWait / 2);
  assert.equal(world.state(), "open");
  world.works.running.delete(1);
  world.goesOn(began);
  await world.advance(quiet);
  assert.equal(world.state(), "open");
  await world.ends(complete);
  await world.advance(quiet);
  assert.equal(world.state(), "needs user");
});

test("a run keeps the works of its first attempt after a retry, and a refused send starts none", async (context) => {
  const world = await started(context);
  await world.ends(complete);
  const [first] = world.team().board.silentRuns();
  world.write("insert into mark (text, delivery, kind, sending_ms) select 'again', id, 'go on', sending_ms + 500 from delivery; insert into mark (text, delivery, kind, sending_ms, refused_ms) select 'refused', id, 'message', 1, 2 from delivery; update delivery set sending_ms = sending_ms + 500");
  assert.equal(world.team().board.silentRuns()[0]?.startedAtMilliseconds, first?.startedAtMilliseconds);
});

// The bot started its own card at 16:41:42 and a command at 16:48:07, in the same turn. The message of the card went out at 16:48:16.
async function commandBeforeMessage(context: TestContext): Promise<World> {
  const world = await started(context, 1, { reminds: true });
  const startedAt = Number(world.rows("select started_ms from card_run").flat()[0]);
  world.write(`update card_run set started_ms = ${startedAt - 394_000}; update message set created_ms = ${startedAt - 394_000} where run = 1`);
  world.works.startedAtMilliseconds = startedAt - 9000;
  world.works.running.set(1, ["npm run checks"]);
  return world;
}
const lineOf = (world: World) => world.team().works.works("open").map((work) => workOf(work, world.viewOf, { hasOldCommand: () => false } as never, { isInTurn: () => false, now: () => world.clock.now }).kind);

test("a command that began in the run before its message arrived holds the reminder, and the card says that it runs", async (context) => {
  const world = await commandBeforeMessage(context);
  await world.ends(reply("I wait for the checks"), complete);
  await world.advance(5 * 60_000);
  assert.deepEqual([parts(world), world.questions(), lineOf(world)], [["card"], [], ["inBackground"]]);
  world.fromBot(2, 1, "The main branch changed");
  await receivesNext(world);
  await world.ends(complete);
  await world.advance(5 * 60_000);
  assert.deepEqual([parts(world), world.questions(), lineOf(world)], [["card"], [], ["inBackground"]]);
  world.works.running.delete(1);
  await world.advance(quiet);
  assert.deepEqual(parts(world), ["card", "reminder"]);
});

test("a command that began before the reminder holds the question to the user", async (context) => {
  const world = await started(context, 1, { reminds: true });
  world.works.startedAtMilliseconds = world.clock.now;
  await world.ends(complete);
  await world.advance(quiet);
  // The server didn't see the command until now, or its hour had passed.
  world.works.running.set(1, ["npm run checks"]);
  await receivesNext(world);
  await world.ends(complete);
  await world.advance(5 * 60_000);
  assert.deepEqual([parts(world), world.state(), lineOf(world)], [["card", "reminder"], "open", ["inBackground"]]);
  world.works.running.delete(1);
  await world.advance(quiet);
  assert.equal(world.state(), "needs user");
});

test("a command from before the run holds nothing, also when the run waited for another card", async (context) => {
  const world = await commandBeforeMessage(context);
  world.works.startedAtMilliseconds = Number(world.rows("select created_ms from message where run = 1").flat()[0]) - 1;
  // The run of a card that waited is older than its first message.
  world.write("update card_run set started_ms = started_ms - 60000");
  await world.ends(complete);
  assert.deepEqual(lineOf(world), ["working"]);
  await world.advance(quiet);
  assert.deepEqual(parts(world), ["card", "reminder"]);
});

test("the work that the run left in the background holds the reminder, for one hour at most", async (context) => {
  const ends = await started(context, 1, { reminds: true });
  ends.works.startedAtMilliseconds = ends.clock.now;
  ends.works.running.set(1, ["tests"]);
  await ends.ends(complete);
  await ends.advance(longestWorkWait / 2);
  assert.deepEqual(parts(ends), ["card"]);
  ends.works.running.delete(1);
  await ends.advance(quiet);
  assert.deepEqual(parts(ends), ["card", "reminder"]);
  const long = await started(context, 1, { reminds: true });
  long.works.startedAtMilliseconds = long.clock.now;
  long.works.running.set(1, ["server"]);
  await long.ends(complete);
  await long.advance(longestWorkWait - 20_000);
  assert.deepEqual(parts(long), ["card"]);
  await long.advance(quiet);
  assert.deepEqual(parts(long), ["card", "reminder"]);
});

test("the sleep of the computer doesn't count in that hour, which begins again when it wakes", async (context) => {
  const asleep = async (left: readonly string[]) => {
    const world = await started(context, 1, { reminds: true });
    world.works.startedAtMilliseconds = world.clock.now;
    world.works.running.set(1, ["tests"]);
    await world.ends(complete);
    await world.advance(5 * 60_000);
    world.clock.now += 8 * longestWorkWait;
    world.awake.since = world.clock.now;
    world.works.running.set(1, left);
    return world;
  };
  const running = await asleep(["tests"]);
  await running.advance(longestWorkWait - 20_000);
  assert.deepEqual(parts(running), ["card"]);
  await running.advance(quiet);
  assert.deepEqual(parts(running), ["card", "reminder"]);
  const over = await asleep([]);
  await over.advance(quiet);
  assert.deepEqual(parts(over), ["card", "reminder"]);
});

test("only a work of the run holds the reminder, and one that the view leaves out may be of the run", () => {
  const run = { startedAtMilliseconds: 100, endedAtMilliseconds: 200 };
  const still = { status: "done", statusChangedAtMilliseconds: 200, conversationChangedAtMilliseconds: 200 } as const;
  const isTime = (changes: Partial<Parameters<typeof isTimeToRemind>[1]>) => isTimeToRemind(run, { isSameSession: true, still, view: { kind: "notKnown" }, awakeSince: -Infinity, now: 20_200, ...changes });
  assert.deepEqual([isTime({ view: works(99) }), isTime({ view: works(100) }), isTime({ view: works(99, 2) }), isTime({})], [true, false, false, true]);
  assert.deepEqual([isTime({ now: 20_199 }), isTime({ still: { ...still, status: "working" } }), isTime({ still: { ...still, status: null } })], [false, false, false]);
  assert.equal(isTime({ now: 201, isSameSession: false }), true);
});

test("a bot that works again, or a result that waits, holds the reminder, and a dropped result brings it", async (context) => {
  const world = await endedOnce(context);
  world.goesOn(began);
  await world.advance(quiet * 4);
  assert.deepEqual(parts(world), ["card"]);
  world.gives("done");
  await world.ends(interrupted);
  await world.advance(quiet);
  assert.deepEqual([world.state(), parts(world)], ["open", ["card", "reminder"]]);
  const waits = await endedOnce(context);
  waits.broken.conversations = true;
  waits.give("done");
  await waits.advance(longestWorkWait * 2);
  assert.deepEqual([waits.outcomes(), parts(waits)], [[null], ["card"]]);
});

test("a card that left Doing or was removed gets no reminder: the run ends without a result, and both texts say so", async (context) => {
  for (const request of [toTodo, { kind: "remove" }] as const) {
    const world = await endedOnce(context);
    world.ask(request);
    await world.advance(quiet);
    assert.deepEqual([world.run(), parts(world), world.questions()], [[["not finished", null, "app"]], ["card"], []]);
    if (request.kind === "remove") continue;
    assert.equal(world.history().at(-1), "The run of maple ended without a result");
    const { board } = world.team();
    const shown = createBoardCommand(board, createBoard(board, () => 1))(1, { kind: "showCard", card: "ONE-1" });
    assert.match(shown && shown.kind !== "refused" ? boardText(shown) : "", /ended the run of maple: not finished\n +Reason:\n +\| ?ended without a result/);
  }
});

test("an ordinary message is no reminder, and its end doesn't ask the user", async (context) => {
  const world = await endedOnce(context);
  world.fromUser("hello", 1);
  await receivesNext(world);
  await world.ends(complete);
  assert.deepEqual([world.state(), parts(world)], ["open", ["card"]]);
  await world.advance(quiet);
  assert.deepEqual([world.state(), parts(world)], ["open", ["card", "reminder"]]);
});

test("a question of the bot cancels the reminder that still waits", async (context) => {
  const world = await started(context, 1, { reminds: true });
  await world.ends(complete);
  world.goesOn(began);
  await world.advance(longestWorkWait);
  assert.deepEqual([parts(world), world.states()], [["card", "reminder"], ["finished", "waiting"]]);
  world.gives("needs user", "Which one?");
  world.typed.add(world.terminalOf(1));
  await world.ends(complete);
  assert.deepEqual([world.state(), world.states(), world.questions().map(({ text }) => text)], ["needs user", ["finished", "cancelled"], ["Which one?"]]);
});

test("a run whose message is tried again after a failure, or whose bot is being removed, gets no reminder", async (context) => {
  const lost = await started(context, 1, { reminds: true });
  await lost.ends(failed(false));
  await lost.advance(quiet);
  assert.deepEqual([lost.state(), parts(lost)], ["open", ["card"]]);
  const removed = await endedOnce(context);
  removed.write("update bot set removing_ms = 1 where id = 1");
  await removed.advance(longestWorkWait * 2);
  assert.deepEqual([removed.state(), parts(removed)], ["open", ["card"]]);
});

test("a server that starts again waits a moment before the reminder, and sends one also for a session that ended", async (context) => {
  const world = await endedOnce(context);
  await world.stop();
  world.write("update session set ended_ms = 5 where bot = 1");
  world.clock.now += longestWorkWait * 3;
  await world.start();
  world.followReminders();
  await world.advance(graceForReminders - 1);
  assert.deepEqual(parts(world), ["card"]);
  await world.advance(quiet);
  assert.deepEqual(parts(world), ["card", "reminder"]);
});

test("a second look at a run that already got its reminder changes nothing", async (context) => {
  const world = await started(context);
  await world.ends(complete);
  const { board } = world.team();
  const [run] = board.silentRuns();
  const remind = () => board.endSilence(run ?? assert.fail(), () => ({ kind: "remind", text: "x" }), 9);
  remind();
  remind();
  assert.deepEqual(parts(world), ["card", "reminder"]);
  world.write("insert into mark (text, delivery, kind, sending_ms) select 'second', id, 'message', 1 from delivery where state = 'waiting'; update delivery set state = 'finished', session = 1, mark = 'second', sending_ms = 1, ended_ms = 2 where state = 'waiting'");
  remind();
  assert.deepEqual([parts(world), board.silentRuns().length], [["card", "reminder"], 1], "the older end was already answered");
});

const minute = 60_000;

function withClock(context: TestContext, world: World) {
  const clock = createReminderClock({ store: world.team().ownReminders, now: () => world.clock.now, after: world.after, onSent: world.queue().changed, onError: (error) => assert.fail(String(error)) });
  context.after(clock.stop);
  return (minutes: number, text = "Look at the build", bot = 1) => {
    const added = world.team().ownReminders.add({ session: bot, text, afterMilliseconds: minutes * minute, most: 3 }, world.clock.now);
    clock.look();
    return added.kind === "added" ? added.reminder.id : assert.fail(added.kind);
  };
}

test("a bot that set a reminder for itself is asked for the result only after the turn of that reminder", async (context) => {
  const world = await started(context, 1, { reminds: true });
  withClock(context, world)(90);
  await world.ends(reply("I wait for the build"), complete);
  await world.advance(80 * minute);
  assert.deepEqual([parts(world), world.state()], [["card"], "open"]);
  world.status(1, "working");
  await world.advance(20 * minute);
  assert.deepEqual([world.states(), parts(world)], [["finished", "waiting"], ["card"]], "it waits in the queue");
  world.status(1, "done");
  await world.advance(6000);
  await receivesNext(world);
  await world.advance(quiet);
  assert.deepEqual(parts(world), ["card"], "it works on the reminder");
  await world.ends(reply("Not ready"), complete);
  assert.deepEqual(parts(world), ["card"], "it may begin another turn, also more than one hour after the card");
  await world.advance(quiet);
  assert.deepEqual([parts(world), world.state()], [["card", "reminder"], "open"]);
  await receivesNext(world);
  await world.ends(complete);
  await world.advance(quiet);
  assert.deepEqual([world.state(), world.errors], ["needs user", []]);
});

test("a result in the turn of the reminder ends the run, and a reminder set in that turn holds it again", async (context) => {
  const world = await started(context, 1, { reminds: true });
  const add = withClock(context, world);
  add(15);
  await world.ends(complete);
  await world.advance(15 * minute);
  await receivesNext(world);
  add(15, "Look again");
  await world.ends(complete);
  await world.advance(14 * minute);
  assert.deepEqual([parts(world), world.state()], [["card"], "open"]);
  await world.advance(minute);
  await receivesNext(world);
  world.gives("done");
  await world.ends(complete);
  assert.deepEqual([parts(world), world.state(), world.place()], [["card"], "done", "done"]);
});

test("a cancelled reminder, one set before the card and one of another bot hold nothing", async (context) => {
  const cancelled = await started(context, 1, { reminds: true });
  const id = withClock(context, cancelled)(60);
  await cancelled.ends(complete);
  await cancelled.advance(quiet);
  assert.deepEqual(parts(cancelled), ["card"]);
  assert.equal(cancelled.team().ownReminders.cancel(1, id, cancelled.clock.now), "cancelled");
  await cancelled.advance(quiet);
  assert.deepEqual(parts(cancelled), ["card", "reminder"]);

  const older = await started(context, 1, { reminds: true });
  withClock(context, older)(60);
  older.write("update own_reminder set set_ms = (select min(sending_ms) - 1 from mark)");
  await older.ends(complete);
  await older.advance(quiet);
  assert.deepEqual(parts(older), ["card", "reminder"]);

  const other = await started(context, 1, { reminds: true });
  withClock(context, other)(60, "Look at the build", 2);
  await other.ends(complete);
  await other.advance(quiet);
  assert.deepEqual(parts(other), ["card", "reminder"]);
});

for (const state of ["failed", "unconfirmed"]) {
  test(`a reminder whose message is ${state} doesn't hold the run`, async (context) => {
    const world = await started(context, 1, { reminds: true });
    withClock(context, world)(15);
    await world.ends(complete);
    await world.advance(15 * minute);
    assert.deepEqual([world.states(), parts(world)], [["finished", "sending"], ["card"]]);
    world.write(`update delivery set state = '${state}', ended_ms = ${state === "failed" ? world.clock.now : "null"} where state = 'sending'`);
    await world.advance(quiet);
    assert.deepEqual(parts(world), ["card", "reminder"]);
  });
}

test("the message of a reminder set before the card holds nothing while it waits in the queue", async (context) => {
  const world = await started(context, 1, { reminds: true });
  withClock(context, world)(15);
  world.write("update own_reminder set set_ms = (select min(sending_ms) - 1 from mark)");
  await world.advance(15 * minute);
  world.team().queue.pause(world.clock.now);
  await world.ends(complete);
  await world.advance(quiet);
  assert.deepEqual([world.states().slice(0, 2), parts(world)], [["finished", "waiting"], ["card", "reminder"]]);
});

const lastWords = (world: World) => [world.questions()[0]?.lastWords, world.team().works.works("open")[0]?.question.lastWords];

test("the question after two ends has what the bot said in the second one, its hour, and if it was cut", async (context) => {
  const world = await endedOnce(context);
  await world.advance(quiet);
  await receivesNext(world);
  await world.ends(reply(`${"🌳".repeat(299)}ab`), complete);
  await world.advance(quiet);
  const atMilliseconds = Number(world.rows("select created_ms from message where author = 'bot' order by id desc limit 1").flat()[0]);
  assert.deepEqual(lastWords(world), [{ kind: "said", text: `${"🌳".repeat(299)}a`, atMilliseconds, isCut: true }, { kind: "said", text: `${"🌳".repeat(299)}ab`, atMilliseconds, isCut: false }]);
  assert.deepEqual(lastWords(await endedTwice(context)), [{ kind: "nothing" }, { kind: "nothing" }]);
  world.write("update card_run set silent_in = null");
  assert.deepEqual(lastWords(world), [{ kind: "notKnown" }, { kind: "notKnown" }], "asked by an older version");
});

test("the question of the app leaves when the bot surely works again, and comes back once if that also ends without a result", async (context) => {
  const world = await endedTwice(context);
  const [first] = world.questions();
  world.goesOn(began);
  await world.advance(6000);
  await world.ends(complete);
  await world.advance(quiet);
  assert.deepEqual(world.questions(), [first], "a short turn changes nothing");
  const { board } = world.team();
  board.endSilence(board.silentRuns()[0] ?? assert.fail(), () => ({ kind: "ask" }), world.clock.now);
  assert.deepEqual(world.questions(), [first], "it isn't asked twice");
  world.goesOn(began);
  await world.advance(surelyWorks + 5000);
  assert.deepEqual([world.state(), world.questions(), parts(world)], ["open", [], ["card", "reminder"]]);
  assert.equal(world.answer("Go on", { question: first?.question ?? 0 }).kind, "questionClosed");
  await world.stop();
  await world.start();
  world.followResults();
  world.followReminders();
  await world.advance(graceForReminders + 5000);
  assert.deepEqual(world.questions(), [], "a restart in the middle");
  await world.ends(complete);
  await world.advance(quiet);
  const [second] = world.questions();
  assert.ok(second && first && second.question > first.question);
  await world.advance(quiet * 4);
  assert.deepEqual([world.questions(), parts(world)], [[second], ["card", "reminder"]]);
  world.goesOn(began);
  await world.advance(surelyWorks * 3);
  assert.deepEqual(world.questions(), [second], "it leaves only once for a turn");
  await world.ends(complete);
  world.works.startedAtMilliseconds = world.clock.now;
  world.works.running.set(1, ["tests"]);
  await world.advance(6000);
  assert.deepEqual(world.questions(), [], "a work of the run still takes it away");
  world.works.running.delete(1);
  await world.advance(quiet);
  assert.equal(world.answer("Go on").kind, "answered");
  assert.deepEqual(world.rows("select was_taken_back from card_run"), [[0]], "the answer of the user begins again");
  await receivesNext(world);
  world.goesOn(began);
  world.gives("done");
  await world.ends(complete);
  assert.deepEqual([world.state(), world.questions()], ["done", []]);
});

test("the question of the app leaves while a work of the run goes on, for one hour at most, and one of the bot never leaves", async (context) => {
  const world = await endedTwice(context);
  world.works.startedAtMilliseconds = world.clock.now;
  world.works.running.set(1, ["tests"]);
  await world.advance(6000);
  assert.deepEqual([world.state(), world.questions()], ["open", []]);
  await world.advance(longestWorkWait);
  const [again] = world.questions();
  assert.equal(world.state(), "needs user");
  world.awake.since = world.clock.now;
  await world.advance(quiet);
  assert.deepEqual(world.questions(), [again], "a server that was left running");

  const asking = await started(context, 1, { reminds: true });
  asking.gives("needs user", "Which one?");
  await asking.ends(complete);
  asking.works.startedAtMilliseconds = asking.clock.now;
  asking.works.running.set(1, ["tests"]);
  asking.goesOn(began);
  await asking.advance(surelyWorks * 3);
  assert.deepEqual([asking.state(), asking.questions()[0]?.text, asking.questions()[0]?.lastWords], ["needs user", "Which one?", undefined]);
});

test("a work from before the run, another session and an unknown view don't take the question back", () => {
  const run = { startedAtMilliseconds: 100, endedAtMilliseconds: 200, wasTakenBack: false };
  const still = { status: "done", statusChangedAtMilliseconds: 200, conversationChangedAtMilliseconds: 200 } as const;
  const goesOn = (changes: Partial<Parameters<typeof goesOnAlone>[1]>) => goesOnAlone(run, { isSameSession: true, still, view: { kind: "notKnown" }, now: 20_200, ...changes });
  assert.deepEqual([goesOn({}), goesOn({ view: works(99) }), goesOn({ view: works(100) }), goesOn({ view: works(100), isSameSession: false })], [false, false, true, false]);
  const working = { ...still, status: "working" } as const;
  assert.deepEqual([goesOn({ still: working, now: 10_199 }), goesOn({ still: working, now: 10_200 })], [false, true]);
});
