import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { Entry } from "../server/core/ports/conversations.ts";
import type { CardRequest } from "../server/core/team/board.ts";
import { createBoard } from "../server/core/team/board.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { dropReasons, endingInTurn, endingWithDelivery } from "../server/core/team/result-turns.ts";
import { createResults, effectOf, type ResultRequest } from "../server/core/team/run-results.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import { problemWithText } from "../server/core/team/text.ts";
import { userRules } from "../server/core/team/user-calls.ts";
import { changeText } from "../web/board/text.ts";
import { complete, deliveringWorld, failed, interrupted } from "./delivering-world.ts";
import { changeModelOf } from "./models.ts";

type Told = Parameters<Awaited<ReturnType<typeof deliveringWorld>>["tell"]>[1];
type World = Awaited<ReturnType<typeof started>>;
const key = (number: number) => ({ project: 1, number });
const names = (bot: number) => ["", "maple", "biscuit"][bot] ?? "";
const reply = (text: string): Told => ({ kind: "reply", text });
const began: Told = { kind: "began", works: ["a"] };
const receiptNumber = (number: number) => String(number).padStart(32, "0");

// Cards of maple, each one started and received by it. The first one is in its turn.
async function started(context: TestContext, cards = 1, { hidesOutput = false } = {}) {
  const world = await deliveringWorld(context, ["maple", "biscuit"], { ...deliveryRules, user: userRules("zoe") });
  if (hidesOutput) delete world.conversations.findReceipt;
  let receipts = 0;
  const board = () => createBoard(world.team().board, () => world.clock.now);
  const runs = () => createRuns(world.team().board, () => world.clock.now);
  const results = () => createResults({ store: world.team().board, hasReceipts: () => !hidesOutput, newReceipt: () => receiptNumber((receipts += 1)), now: () => world.clock.now });
  const read = (number: number) => world.team().board.card(key(number)) ?? assert.fail(`no card ${number}`);
  const startCard = (number: number) => {
    const last = world.team().board.history(key(number)).at(-1) ?? assert.fail("no history");
    const { kind } = runs().start(key(number), { request: crypto.randomUUID(), version: read(number).version, lastLine: { source: last.source, id: last.id }, missing: null });
    assert.equal(kind, "started");
  };
  Array.from({ length: cards }, (_, index) => index + 1).forEach((number) => {
    board().create({ kind: "user" }, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1, ideaOf: null });
    startCard(number);
  });
  world.followResults();
  await world.look(1);
  world.receives(1);
  await world.look(1);

  const give = (kind: ResultRequest["kind"], text = "It works", { run = 1, card = run, bot = 1 }: { readonly run?: number; readonly card?: number; readonly bot?: number } = {}) => results().give(Number(world.rows(`select id from session where bot = ${bot} order by id desc limit 1`).flat()[0]), { card, run, kind, text });
  // The bot runs the command and Claude Code writes its output.
  const gives = (...words: Parameters<typeof give>) => {
    const given = give(...words);
    const { receipt } = given.kind === "saved" ? given : assert.fail(given.kind);
    world.tell(1, { kind: "receipt", receipt });
  };
  const ends = async (...entries: readonly Told[]) => {
    world.tell(1, ...entries);
    world.status(1, "done");
    await world.look(1);
    await world.advance(9000);
  };
  const goesOn = (...entries: readonly Told[]) => {
    world.tell(1, ...entries);
    world.status(1, "working");
  };
  const run = () => world.rows("select state, result_text, ended_by from card_run order by id");
  const state = () => world.rows("select state from card_run order by id").flat()[0];
  const outcomes = () => world.rows("select coalesce(reason, outcome) from card_result order by id").flat();
  const history = (number = 1) => world.team().board.history(key(number)).map((change) => changeText(change, names));
  const ask = (request: CardRequest, number = 1) => assert.equal(board().change({ kind: "user" }, key(number), read(number).version, request).kind, "changed");
  const questions = () => world.team().inbox.questions();
  const answer = (text: string, changes: { readonly question?: number; readonly request?: string; readonly card?: number; readonly run?: number } = {}) =>
    results().answer(key(changes.card ?? 1), changes.run ?? 1, { request: changes.request ?? crypto.randomUUID(), question: changes.question ?? questions()[0]?.question ?? 0, text });
  return { ...world, startCard, give, gives, ends, goesOn, run, state, outcomes, history, ask, questions, answer, place: (number = 1) => read(number).place };
}

const toTodo: CardRequest = { kind: "move", place: "todo", before: null };

async function asked(context: TestContext, text = "Which one?"): Promise<World> {
  const world = await started(context);
  world.gives("needs user", text);
  await world.ends(reply("I asked"), complete);
  return world;
}

test("done takes the card to the end of Done after the turn ends, with the line of the run first and the move of the app after it", async (context) => {
  const world = await started(context, 2);
  world.ask({ kind: "move", place: "done", before: null }, 2);
  world.gives("done");
  await world.advance(30_000);
  assert.deepEqual([world.run()[0], world.place(), world.outcomes()], [["open", null, null], "doing", [null]], "the turn goes on");
  await world.ends(reply("Ready"), complete);
  assert.deepEqual([world.run()[0], world.outcomes()], [["done", "It works", "bot"], ["counted"]]);
  assert.deepEqual(world.team().board.cards(1, { place: "done" }).map(({ number }) => number), [2, 1]);
  assert.deepEqual(world.history().slice(-2), ["maple gave a result: done", "The app moved it from Doing to Done"]);
  assert.deepEqual(world.errors, []);
});

test("not finished ends the run and leaves the card in Doing, without a line in the Inbox", async (context) => {
  const world = await started(context);
  world.gives("not finished", "The server is off");
  await world.ends(complete);
  assert.deepEqual([world.run(), world.place(), world.questions()], [[["not finished", "The server is off", "bot"]], "doing", []]);
});

test("a result of a turn that fails, is interrupted, has no end or gets a message of the app before its end is dropped with the reason", async (context) => {
  const cases: readonly (readonly [readonly Told[], string])[] = [
    [[failed(true)], dropReasons.failed],
    [[reply("x"), { kind: "received", text: '<guild id="other" from="app">\nx\n</guild>' }, complete], dropReasons.open],
  ];
  for (const [entries, reason] of cases) {
    const world = await started(context);
    world.gives("done");
    await world.ends(...entries);
    assert.deepEqual([world.outcomes(), world.place()], [[reason], "doing"]);
  }
  const later = await started(context);
  await later.ends(complete);
  later.goesOn(began);
  later.gives("done");
  await later.ends(interrupted);
  assert.deepEqual([later.outcomes(), later.state()], [[dropReasons.stopped], "open"]);
  const open = await started(context);
  await open.ends(complete);
  open.goesOn(began);
  open.gives("done");
  await open.ends(reply("x"));
  assert.deepEqual(open.outcomes(), [null], "it may still write its end");
  await open.advance(20_000);
  assert.deepEqual([open.outcomes(), open.state()], [[dropReasons.open], "open"]);
});

test("a turn of the message of the run that is interrupted ends the run, and its result isn't read anymore", async (context) => {
  const world = await started(context);
  world.gives("done");
  await world.ends(interrupted);
  assert.deepEqual([world.run(), world.place(), world.team().board.waitingResults()], [[["interrupted", null, "app"]], "doing", []]);
});

test("a bot that goes on after done moves nothing until it ends, and its last result counts", async (context) => {
  const world = await started(context);
  world.gives("done", "First");
  world.gives("not finished", "Second");
  await world.ends(complete);
  assert.deepEqual([world.run(), world.outcomes(), world.place()], [[["not finished", "Second", "bot"]], ["replaced", "counted"], "doing"]);
});

test("a hidden output doesn't count, and the one before it in the same turn does", async (context) => {
  const hidden = await started(context);
  assert.equal(hidden.give("done").kind, "saved");
  await hidden.ends(complete);
  await hidden.advance(20_000);
  assert.deepEqual([hidden.outcomes(), hidden.run()], [[dropReasons.notFound], [["open", null, null]]]);
  const both = await started(context);
  both.gives("done");
  both.give("not finished");
  await both.ends(complete);
  assert.deepEqual([both.state(), both.place()], ["done", "done"]);
});

test("a long turn doesn't search again and again for an output that isn't there", async (context) => {
  const world = await started(context);
  let searches = 0;
  world.during.search = () => (searches += 1);
  world.give("done");
  await world.advance(60_000);
  const first = searches;
  await world.advance(600_000);
  assert.deepEqual([first > 0 && first <= 13, searches - first], [true, 0]);
});

test("a result given in the turn that the end of a work begins counts, also while the next turn runs", async (context) => {
  const world = await started(context);
  await world.ends(reply("Tests started"), complete);
  assert.deepEqual(world.run(), [["open", null, null]]);
  world.goesOn(began);
  world.gives("done");
  world.goesOn(complete, began, reply("other"));
  await world.advance(6000);
  assert.deepEqual([world.state(), world.place()], ["done", "done"]);
});

test("each of two open runs of one bot gets its own result, given in one turn", async (context) => {
  const world = await started(context, 2);
  world.write("insert into mark (text, delivery, kind, sending_ms) values ('sent', 2, 'message', 1)");
  world.gives("not finished", "Two", { run: 2 });
  world.gives("done", "One", { run: 1 });
  await world.ends(complete);
  assert.deepEqual(world.run(), [["done", "One", "bot"], ["not finished", "Two", "bot"]]);
});

test("a result is refused for another card, for a run of another bot, for one that wasn't sent or has ended, and without a text", async (context) => {
  const world = await started(context, 2);
  const refused = (...words: Parameters<World["give"]>) => world.give(...words).kind;
  assert.deepEqual([refused("done", "x", { card: 2 }), refused("done", "x", { run: 9 }), refused("done", "x", { bot: 2 }), refused("done", "x", { run: 2 })], ["notYourRun", "notYourRun", "notYourRun", "notYourRun"]);
  assert.deepEqual([refused("done", " "), refused("done", "a\u001Bb")], ["textRefused", "textRefused"]);
  world.gives("done");
  await world.ends(complete);
  assert.equal(refused("done"), "runEnded");
  world.write("update session set ended_ms = 1 where bot = 1");
  assert.equal(refused("done"), "sessionEnded");
  assert.deepEqual(world.outcomes(), ["counted"]);
});

test("a result of an old run doesn't reach the new run of the same card", async (context) => {
  const world = await started(context);
  world.gives("done", "Old");
  world.write("update delivery set state = 'cancelled', ended_ms = 1; update card_run set state = 'cancelled', reason = 'x', ended_by = 'user', ended_ms = 1, after_change = 1, step = 1");
  world.startCard(1);
  await world.ends(complete);
  assert.deepEqual([world.run()[1], world.give("done").kind], [["open", null, null], "runEnded"]);
});

test("a card out of Doing, removed, fixed during the run or with a Check doesn't move, and the result is only saved", async (context) => {
  const cases: readonly (readonly [string, (world: World) => void, string | null])[] = [
    ["moved", (world) => world.ask(toTodo), "todo"],
    ["removed", (world) => world.ask({ kind: "remove" }), null],
    ["fixed", (world) => world.ask({ kind: "fix", isFixed: true }), "doing"],
    ["with a Check", (world) => world.write("insert into card_check (card, project, command, folder, folder_identity, team, team_folder, after_change, step, created_ms) select id, project, 'true', '/t', '1', 't', '/t', 1, 1, 1 from card"), "doing"],
  ];
  for (const [name, change, place] of cases) {
    const world = await started(context);
    change(world);
    world.gives("done");
    await world.ends(complete);
    assert.deepEqual([world.run(), world.rows("select place from card where removed_ms is null").flat()[0] ?? null], [[["done", "It works", "bot"]], place], name);
  }
  const away = await started(context);
  away.ask(toTodo);
  away.gives("needs user", "Which one?");
  await away.ends(complete);
  assert.deepEqual([away.run(), away.questions()], [[["not finished", "Which one?", "bot"]], []], "it asks nothing");
});

test("needs user keeps the card in Doing with one question, and a call in the answer of the same turn has no line of its own", async (context) => {
  const world = await started(context);
  world.gives("needs user", "Which one?");
  await world.ends(reply("@zoe which one?"), complete);
  assert.deepEqual([world.run(), world.place()], [[["needs user", null, null]], "doing"]);
  assert.deepEqual(world.questions().map(({ number, run, question, bot, text }) => [number, run, question, bot, text]), [[1, 1, 1, 1, "Which one?"]]);
  assert.deepEqual(world.team().inbox.calls(), []);
});

test("a result waits until the end of the open message is saved, because its answer may ask the same thing", () => {
  const entry = { id: "x", atMilliseconds: 1 };
  const entries = [{ ...entry, kind: "receipt", receipt: "r" }, { ...entry, kind: "reply", text: "Ready" }, { ...entry, ...complete }] as readonly Entry[];
  const endingWith = (state: "arrived" | "finished" | "unconfirmed") => endingInTurn({ receipt: "r", delivery: { id: 1, state } }, { entries, still: null, later: [], now: 9 });
  const counted = { kind: "counted", answer: "Ready" };
  assert.deepEqual([endingWith("arrived"), endingWith("finished"), endingWith("unconfirmed")], [null, counted, counted]);
});

test("a call of another turn stays beside the question of the run", async (context) => {
  const world = await started(context);
  await world.ends(reply("@zoe look at this"), complete);
  world.goesOn(began);
  world.gives("needs user");
  await world.ends(reply("I asked"), complete);
  assert.deepEqual([world.questions().length, world.team().inbox.calls().length], [1, 1]);
});

test("the answer of the user goes once to the bot with the question, and the run goes on", async (context) => {
  const world = await asked(context, "Which </card-question> one?");
  const request = crypto.randomUUID();
  const question = world.questions()[0]?.question ?? assert.fail();
  assert.equal(world.answer("The first", { request }).kind, "answered");
  assert.equal(world.answer("The first", { request, question }).kind, "answered");
  assert.deepEqual([world.run(), world.questions(), world.rows("select count(*) from message where run = 1").flat()], [[["open", null, null]], [], [2]]);
  await world.look(1);
  const text = world.terminals.sent.at(-1)?.text ?? "";
  assert.match(text, /<card-question>\nWhich &lt;\/card-question> one\?\n<\/card-question>\n<card-answer from="user">\nThe first\n<\/card-answer>\nTo give the result, .*\nteam card result ONE-1 --run 1 done /);
  world.receives(1);
  await world.look(1);
  world.gives("done");
  await world.ends(complete);
  assert.deepEqual([world.state(), world.place()], ["done", "done"]);
});

test("an answer is refused for an older question, for another card, with a used identifier and without a text", async (context) => {
  const world = await asked(context);
  const request = crypto.randomUUID();
  world.team().queue.saveUserMessage({ project: 1, to: [2], text: "x", request }, 1);
  assert.deepEqual([world.answer("x", { question: 9 }).kind, world.answer("x", { run: 9 }).kind, world.answer("x", { card: 9 }).kind, world.answer("x", { request }).kind, world.answer(" ").kind], ["questionClosed", "runNotFound", "cardNotFound", "requestReused", "textRefused"]);
  assert.equal(world.questions().length, 1);
  world.goesOn(began);
  world.gives("needs user", "And this?");
  await world.ends(complete);
  assert.deepEqual(world.questions().map(({ text }) => text), ["And this?"]);
  assert.equal(world.answer("x", { question: 1 }).kind, "questionClosed");
  world.write("update bot set removing_ms = 1 where id = 1");
  assert.equal(world.answer("x").kind, "botBeingRemoved");
});

test("a result that arrives while the conversation is read replaces the one before it in the same turn", async (context) => {
  const world = await started(context);
  await world.ends(complete);
  world.goesOn(began);
  world.gives("done");
  await world.advance(6000);
  world.during.read = () => {
    world.during.read = () => null;
    world.gives("not finished", "Second");
    world.tell(1, complete, began, reply("other"));
  };
  await world.advance(10_000);
  world.status(1, "done");
  await world.look(1);
  await world.advance(9000);
  assert.deepEqual([world.outcomes(), world.run()], [["replaced", "counted"], [["not finished", "Second", "bot"]]]);
});

test("an older result never replaces a newer one that already counted", async (context) => {
  const world = await started(context);
  world.give("done");
  world.give("needs user", "Which one?");
  const settle = (result: number) => world.team().board.settleResult(result, { kind: "counted", answer: null }, effectOf, 9);
  settle(2);
  settle(1);
  assert.deepEqual([world.outcomes(), world.state(), world.place()], [["replaced", "counted"], "needs user", "doing"]);
});

test("the user can't answer while a newer result waits for its turn, and can if that result is dropped", async (context) => {
  const world = await asked(context);
  world.goesOn(began);
  world.gives("done");
  assert.equal(world.answer("The first").kind, "resultWaits");
  await world.ends(interrupted);
  assert.deepEqual([world.outcomes(), world.answer("The first").kind], [["counted", dropReasons.stopped], "answered"]);
});

test("an ordinary message doesn't answer the question, but a result given in its turn counts and closes it", async (context) => {
  const world = await asked(context);
  world.fromUser("hello", 1);
  await world.look(1);
  world.receives(1);
  await world.look(1);
  assert.equal(world.questions().length, 1);
  world.gives("done");
  await world.ends(complete);
  assert.deepEqual([world.state(), world.place(), world.questions()], ["done", "done", []]);
});

test("a question leaves the Inbox when the user takes the card out of Doing", async (context) => {
  const moved = await asked(context);
  moved.ask(toTodo);
  assert.deepEqual([moved.questions(), moved.state()], [[], "cancelled"]);
  assert.equal(moved.answer("x", { question: 1 }).kind, "questionClosed");
});

test("the server that starts again finds the result, once, and also after the terminal closed", async (context) => {
  for (const closes of [false, true]) {
    const world = await started(context);
    world.gives("done");
    world.tell(1, complete);
    await world.stop();
    if (closes) world.write("update session set ended_ms = 5 where bot = 1");
    await world.start();
    if (!closes) world.status(1, "done");
    world.followResults();
    await world.look(1);
    await world.advance(9000);
    assert.deepEqual([world.state(), world.place(), world.outcomes()], ["done", "done", ["counted"]], String(closes));
  }
});

test("a change of model loses neither an open run, nor a result that waits, nor a question to the user", async (context) => {
  const open = await started(context);
  await open.ends(reply("Not yet"), complete);
  changeModelOf(open, 1);
  await open.advance(9000);
  assert.equal(open.state(), "open");
  open.fromUser("Go on", 1);
  await open.look(1);
  open.receives(1);
  open.gives("done");
  await open.ends(reply("Ready"), complete);
  assert.deepEqual([open.state(), open.outcomes()], ["done", ["counted"]]);

  const waiting = await started(context);
  waiting.gives("done");
  waiting.tell(1, reply("Ready"), complete);
  waiting.status(1, "done");
  changeModelOf(waiting, 1);
  await waiting.look(1);
  await waiting.advance(9000);
  assert.deepEqual([waiting.state(), waiting.outcomes()], ["done", ["counted"]]);

  const question = await asked(context);
  changeModelOf(question, 1);
  await question.advance(9000);
  assert.deepEqual([question.state(), question.questions().length], ["needs user", 1]);
  assert.equal(question.answer("The first").kind, "sent");
  await question.look(1);
  assert.match(question.terminals.sent.at(-1)?.text ?? "", /The first/);
  assert.equal(question.terminals.sent.at(-1)?.to, question.terminalOf(1));
});

test("a conversation that can't be read is told once, and the result waits", async (context) => {
  const world = await started(context);
  world.gives("done");
  world.tell(1, complete);
  world.broken.conversations = true;
  await world.advance(20_000);
  assert.deepEqual([world.errors.filter((error) => error.startsWith("result")).length, world.outcomes()], [1, [null]]);
  world.broken.conversations = false;
  world.status(1, "done");
  await world.look(1);
  await world.advance(20_000);
  assert.equal(world.place(), "done");
});

test("an agent that doesn't show its outputs gives the result with the end of the open message, and never without one", async (context) => {
  const world = await started(context, 1, { hidesOutput: true });
  assert.deepEqual([world.give("not finished").kind, world.give("done").kind], ["saved", "saved"]);
  await world.advance(30_000);
  assert.deepEqual(world.outcomes(), [null, null]);
  await world.ends(complete);
  assert.deepEqual([world.state(), world.outcomes()], ["done", ["replaced", "counted"]]);
  const without = await started(context, 1, { hidesOutput: true });
  await without.ends(complete);
  assert.equal(without.give("done").kind, "noOpenMessage");
  assert.deepEqual(endingWithDelivery({ delivery: { id: 1, state: "interrupted" } }, true), { kind: "dropped", reason: dropReasons.delivery });
});

test("the longest answer fits in one message, also when all of it has to be escaped", async (context) => {
  const longest = "<card".repeat(6000);
  const world = await asked(context, longest);
  assert.equal(world.answer(longest).kind, "answered");
  assert.equal(problemWithText(String(world.rows("select text from message order by id desc limit 1").flat()[0])), null);
});
