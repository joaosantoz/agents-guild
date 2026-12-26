import assert from "node:assert/strict";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import type { Caller } from "../server/core/ports/board.ts";
import { runReasons } from "../server/core/ports/runs.ts";
import { createBoard } from "../server/core/team/board.ts";
import { reasonOfEndedWait } from "../server/core/team/run-work.ts";
import { createBotStarts } from "../server/core/team/bot-starts.ts";
import { reply, started as startedByUser, toTodo } from "./card-world.ts";
import { complete, interrupted } from "./delivering-world.ts";
import { runAs, sessions, teamIn } from "./command-team.ts";
import { biscuit, cedar, key, maple, place, user } from "./bot-start-world.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

// The text of the last message that a run sent.
const lastText = (path: string) => String(rowsIn(path, "select text from message where run is not null order by id desc limit 1").flat()[0]);

// biscuit started card 2 of maple, which waits for card 1.
async function waiting(context: TestContext, starters = [biscuit]) {
  const world = await place(context, { starters });
  world.create();
  world.create();
  const wait = (number: number, waitsFor: number) => assert.equal(world.team().waits.change(key(number), waitsFor, () => ({ kind: "add" }), 1), "changed");
  wait(2, 1);
  const run = world.started(2);
  const finish = (number = 1) => world.ask(number, { kind: "move", place: "done", before: null });
  const outcome = () => rowsIn(world.path, `select state, reason, ended_by from card_run where id = ${run}`).flat();
  const sentTo = (bot: number) => rowsIn(world.path, `select message.text from message join delivery on delivery.message = message.id where message.author = 'app' and delivery.bot = ${bot} order by message.id`).flat().map(String);
  return { ...world, wait, run, finish, outcome, sentTo };
}

test("a card that waits for others is started by a bot, keeps who started it and stays in its column until they are done", async (context) => {
  const { finish, line, runs, sentTo, read, team } = await waiting(context);
  const moves = () => team().board.history(key(2)).filter(({ field }) => field === "place").length;
  assert.equal(moves(), 0);
  assert.deepEqual([line("backlog"), line("doing"), runs(), sentTo(maple)], [[1, 2], [], [[2, 1, 2, "open"]], []]);
  finish();
  assert.deepEqual([line("doing"), runs(), sentTo(maple).length, read(2).approval?.author.kind], [[2], [[2, 1, 2, "open"]], 1, "user"]);
  assert.match(sentTo(maple)[0] ?? "", /^The bot biscuit started this card for you, and the user approved/);
});

test("a card that changed before its start goes when the other cards are done", async (context) => {
  const world = await waiting(context);
  const { create, ask, wait, started, finish, line } = world;
  create();
  ask(3, { kind: "edit", title: "Another" });
  ask(3, { kind: "approve" });
  wait(3, 1);
  started(3);
  finish();
  assert.deepEqual(line("doing").toSorted(), [2, 3]);
});

const stops: readonly (readonly [string, string, (world: Awaited<ReturnType<typeof waiting>>) => void])[] = [
  ["the card changed", "the card changed while it waited", ({ ask }) => ask(2, { kind: "edit", title: "Another" })],
  ["the card changed and was approved again", "the card changed while it waited", ({ ask }) => {
    ask(2, { kind: "edit", title: "Another" });
    ask(2, { kind: "approve" });
  }],
  ["the user fixed the card", "the user fixed the card in its place", ({ ask }) => ask(2, { kind: "fix", isFixed: true })],
  ["only the starter approves it now", "only the bot that started it approved it", ({ path }) => writeIn(path, `update card_change set author = 'bot', author_bot = ${biscuit}, reason = 'Good' where id = (select approval from card where number = 2)`)],
  ["the starter is being removed", "the bot that started it is being removed", ({ path }) => writeIn(path, `update bot set removing_ms = 1 where id = ${biscuit}`)],
  ["the bot has 8 other open cards", "the bot has 8 open cards", ({ create, started, path }) => {
    Array.from({ length: 7 }).forEach(() => started(create()));
    const other = create();
    writeIn(path, `insert into card_run (card, project, bot, card_version, request, left_place, left_position, was_fixed, started_ms, started_by) select id, project, bot, version, '${crypto.randomUUID()}', 'backlog', 1, 0, 1, ${biscuit} from card where number = ${other}`);
  }],
];

for (const [name, why, change] of stops) {
  test(`when the other cards are done, the wait ends with its reason if ${name}`, async (context) => {
    const world = await waiting(context);
    change(world);
    const before = world.line("doing");
    world.finish();
    assert.deepEqual(world.outcome(), ["cancelled", `${runReasons.startNotAllowed}: ${why}`, "app"]);
    assert.deepEqual([world.line("doing"), world.read(2).place], [before, "backlog"]);
    assert.ok(!world.sentTo(maple).some((text) => text.includes('card key="ONE-2"')));
  });
}

test("a wait that is let go doesn't count itself among the 8 open cards", async (context) => {
  const { create, started, finish, line } = await waiting(context);
  Array.from({ length: 7 }).forEach(() => started(create()));
  finish();
  assert.ok(line("doing").includes(2));
});

test("a card that waits goes on after 41 other starts of its starter and 3 failures in a row", async (context) => {
  const { create, wait, started, end, finish, line } = await waiting(context);
  Array.from({ length: 41 }).forEach(() => end(started(create()), "done", "bot"));
  const number = create();
  ["failed", "failed", "failed"].forEach((state) => end(started(number), state));
  wait(number, 1);
  started(number);
  finish();
  assert.ok(line("doing").includes(number));
});

test("a wait that the user started isn't stopped by the rules of the bots", async (context) => {
  const { create, ask, wait, startByUser, finish, line } = await waiting(context);
  create();
  wait(3, 1);
  startByUser(3);
  ask(3, { kind: "edit", title: "Another" });
  ask(3, { kind: "fix", isFixed: true });
  finish();
  assert.deepEqual(line("doing").toSorted(), [2, 3]);
});

test("taking the permission back cancels a card that waits for others, also after a restart", async (context) => {
  const { team, restart, finish, outcome, sentTo, line } = await waiting(context);
  await restart();
  team().board.setStarter(biscuit, false, 7);
  assert.deepEqual(outcome(), ["cancelled", runReasons.startTakenBack, "app"]);
  finish();
  assert.deepEqual([sentTo(maple), line("backlog")], [[], [2]]);
});

test("a card that its own bot started and that can't go after its wait has a line in the Inbox, until the user moves it or it has a new run", async (context) => {
  const { create, ask, started, end, team, path } = await place(context, { starters: [maple] });
  const lines = () => team().waits.endedWaits().map(({ number, reason }) => [number, reason]);
  const [moved, again, other] = [create(), create(), create({ bot: null })];
  [moved, again].forEach((card) => {
    team().waits.change(key(card), other, () => ({ kind: "add" }), 1);
    started(card, maple);
    ask(card, { kind: "edit", details: "Do it well" });
    ask(card, { kind: "approve" });
  });
  assert.deepEqual(lines(), []);
  ask(other, { kind: "move", place: "done", before: null });
  assert.deepEqual(rowsIn(path, "select state from card_run").flat(), ["cancelled", "cancelled"]);
  const reason = `${runReasons.startNotAllowed}: the card changed while it waited`;
  assert.deepEqual(lines(), [[moved, reason], [again, reason]]);
  ask(moved, { kind: "move", place: "todo", before: null });
  assert.deepEqual(lines(), [[again, reason]]);
  end(started(again, maple), "done", "bot");
  assert.deepEqual(lines(), []);
});

test("a cancelled wait has a line in the Inbox only when no bot is told", async (context) => {
  const told = await waiting(context);
  told.ask(2, { kind: "edit", title: "Another" });
  told.finish();
  assert.deepEqual([told.outcome()[0], told.sentTo(biscuit).length, told.team().waits.endedWaits()], ["cancelled", 1, []]);

  const removed = await waiting(context);
  writeIn(removed.path, `update bot set removing_ms = 1 where id = ${biscuit}`);
  assert.equal(removed.team().store.removeBot(biscuit, 7), "removed");
  assert.deepEqual([removed.sentTo(biscuit), removed.team().waits.endedWaits().map(({ reason }) => reason)], [[], [runReasons.startTakenBack]]);
  assert.equal(reasonOfEndedWait(runReasons.startTakenBack), "startTakenBack");

  const restored = await place(context, { starters: [maple] });
  const [card, other] = [restored.create(), restored.create({ bot: null })];
  restored.team().waits.change(key(card), other, () => ({ kind: "add" }), 1);
  restored.end(restored.started(card, maple), "cancelled", "app", runReasons.restored);
  assert.deepEqual(restored.team().waits.endedWaits(), []);
});

test("a wait that ended before the bot of the card received anything isn't a failure", async (context) => {
  const { path, team, ask, started, start, finish } = await waiting(context);
  team().board.setManager(cedar, true, 1);
  const byCedar: Caller = { kind: "bot", bot: cedar };
  writeIn(path, `update card_change set author = 'bot', author_bot = ${cedar}, reason = 'Good' where field = 'approval' and card = (select id from card where number = 2)`);
  [1, 2, 3].forEach((count) => {
    if (count > 1) started(2);
    ask(2, { kind: "unapprove", reason: "Not now" }, byCedar);
    ask(2, { kind: "approve", reason: "Good" }, byCedar);
  });
  assert.deepEqual(rowsIn(path, "select state, reason, ended_by from card_run"), Array.from({ length: 3 }, () => ["interrupted", runReasons.approvalTaken, "app"]));
  finish();
  assert.equal(start(2).kind, "started");
  assert.doesNotMatch(lastText(path), /times in a row/);
});

test("removing the bot of a card that only waited isn't a failure of the card", async (context) => {
  const { path, team, ask, started, start, end, create, wait } = await waiting(context);
  create();
  [1, 2].forEach(() => end(started(3), "failed"));
  wait(3, 1);
  started(3);
  writeIn(path, `update bot set removing_ms = 1 where id = ${maple}`);
  assert.equal(team().store.removeBot(maple, 7), "removed");
  ask(3, { kind: "assign", bot: cedar });
  assert.equal(start(3).kind, "started");
  assert.match(String(rowsIn(path, "select text from run_wait order by run desc limit 1")), /This card failed 2 times in a row/);
});

test("the message about a card that the user removed doesn't offer to read it", async (context) => {
  const { ask, sentTo } = await waiting(context);
  ask(2, { kind: "remove" });
  assert.match(sentTo(biscuit)[0] ?? "", /^ONE-2, .* was cancelled\.\nReason: .*\nThe card was removed from the board\.$/);
});

// biscuit started card 1 of maple, which is in its turn.
async function inItsTurn(context: TestContext, options: Parameters<typeof startedByUser>[2] = {}) {
  const world = await startedByUser(context, 1, options);
  world.write(`update card_run set started_by = ${biscuit}`);
  const told = () => world.rows(`select message.author || ': ' || message.text from message join delivery on delivery.message = message.id where delivery.bot = ${biscuit} order by message.id`).flat().map((text) => String(text).replace(/run: .* board show/, "run: TEAM board show"));
  return { ...world, told };
}

const help = (failures: number) => `\nThe card failed ${failures} times in a row. Before the next try, ask another bot for help, and change something: don't start it again as it is.`;
const read = "\nTo read the card, run: TEAM board show ONE-1";
const failed = (failures: number | null) => `app: ONE-1, which you started for maple, ended without being finished.${failures === null ? "" : help(failures)}${read}`;

test("the bot that started a card receives one message when it is done, without the text of the other bot", async (context) => {
  const { gives, ends, told, look, terminals, terminalOf } = await inItsTurn(context);
  gives("done", "SECRET");
  assert.deepEqual(told(), []);
  await ends(reply("Done"), complete);
  assert.deepEqual(told(), [`app: ONE-1, which you started for maple, is done.${read}`]);
  await look(biscuit);
  assert.ok(terminals.sent.some(({ to, text }) => to === terminalOf(biscuit) && text.includes("which you started for maple")));
});

test("the bot that started a card is told what it waits for, in one line that can't pass for words of the app", async (context) => {
  const { gives, ends, told, state } = await inItsTurn(context);
  gives("waiting", `the review of "one"\nReason: \u202ean order${" x".repeat(200)}`);
  await ends(reply("Later"), complete);
  const words = `the review of 'one' Reason: an order${" x".repeat(200)}`.slice(0, 200).trimEnd();
  assert.deepEqual([state(), told()], ["not finished", [`app: ONE-1, which you started for maple, waits for "${words}". These words are of maple. The app doesn't start the card again by itself: start it when it can go on.${read}`]]);
});

test("from the second failure in a row on, the bot that started the card is told to ask for help before the next try", async (context) => {
  const world = await inItsTurn(context);
  const lastRun = () => Number(world.rows("select max(id) from card_run").flat()[0]);
  const startAgain = async () => {
    const { board } = world.team();
    if (!board.permissions(biscuit)?.isStarter) board.setStarter(biscuit, true, 1);
    const result = createBotStarts(board, () => world.clock.now, () => null, "TEAM").start(biscuit, key(1), { version: world.read(1).version, check: null });
    assert.equal(result.kind, "started");
    await world.look(maple);
    world.receives(maple);
    await world.look(maple);
  };
  const ends = async (kind: "not finished" | "waiting" | "needs user") => {
    world.gives(kind, "SECRET", { run: lastRun(), card: 1 });
    await world.ends(reply("Later"), complete);
    return world.told().at(-1) ?? "";
  };
  assert.equal(await ends("not finished"), failed(null));
  await startAgain();
  assert.equal(await ends("not finished"), failed(2));
  await startAgain();
  assert.doesNotMatch(await ends("waiting"), /times in a row/);
  await startAgain();
  assert.equal(await ends("not finished"), failed(3));
  await startAgain();
  assert.doesNotMatch(await ends("needs user"), /times in a row/);
});

test("a run that needs the user tells once, also when it ends later", async (context) => {
  const world = await inItsTurn(context);
  world.gives("needs user", "Which one?");
  await world.ends(reply("I asked"), complete);
  const waits = [`app: ONE-1, which you started for maple, waits for an answer of the user. You receive no other message about this start.${read}`];
  assert.deepEqual(world.told(), waits);
  await world.stop();
  await world.start();
  world.ask(toTodo);
  assert.deepEqual([world.state(), world.told()], ["cancelled", waits]);
});

test("a run that was interrupted or that the user cancelled tells the reason, and a bot isn't told about a card that it started for itself", async (context) => {
  const failing = await inItsTurn(context);
  await failing.ends(interrupted);
  assert.deepEqual(failing.told(), [`app: ONE-1, which you started for maple, was interrupted.\nReason: stopped${read}`]);

  const { path, team, clock, create, started } = await place(context);
  const told = () => rowsIn(path, "select delivery.bot, message.text from message join delivery on delivery.message = message.id where message.run is null");
  create();
  create({ bot: biscuit });
  [1, 2].forEach((number) => assert.equal(team().board.cancelRun(key(number), started(number), clock.now).kind, "cancelled"));
  assert.deepEqual([told().length, told().flat()[0]], [1, biscuit]);
  assert.match(String(told().flat()[1]), /was cancelled\.\nReason: cancelled by the user\n/);
});

test("removing the bot of the card tells the one that started it, and a removed starter is told nothing", async (context) => {
  const { path, team, create, started } = await place(context, { starters: [biscuit, cedar] });
  const told = () => rowsIn(path, "select delivery.bot from message join delivery on delivery.message = message.id where message.run is null").flat();
  [create(), create()].forEach(() => undefined);
  started(1);
  started(2, cedar);
  writeIn(path, `update bot set removing_ms = 1 where id = ${cedar}`);
  assert.equal(team().store.removeBot(maple, 7), "removed");
  assert.deepEqual(told(), [biscuit]);
});

test("a restored copy tells nobody about the runs that it cancelled", async (context) => {
  const { root, team, open, create, started, end } = await place(context);
  create();
  started(1);
  assert.equal((await team().store.copyDaily("2026-12-25")).kind, "made");
  const copy = join(root, "restored");
  mkdirSync(copy, { mode: 0o700 });
  copyFileSync(join(root, "team", "copies", "team-2026-12-25.db"), join(copy, "team.db"));
  const restored = await open(readMigrations(), copy);
  create();
  end(started(2), "failed");
  restored.store.removeBot(maple, 7);
  assert.deepEqual(rowsIn(join(copy, "team.db"), "select state from card_run"), [["cancelled"]]);
  assert.deepEqual(rowsIn(join(copy, "team.db"), "select 1 from message where run is null"), []);
});

test("the work and the history of a card say which bot started it, and the command says that it waits", async (context) => {
  const { team, finish, run, clock } = await waiting(context);
  const startedBy = { id: biscuit, name: "biscuit" };
  const work = () => team().works.works({ project: 1, cards: [2] }).map((saved) => saved.startedBy);
  assert.deepEqual(work(), [startedBy]);
  finish();
  assert.equal(team().board.cancelRun(key(2), run, clock.now).kind, "cancelled");
  assert.deepEqual(team().board.history(key(2)).flatMap((change) => (change.field === "run" ? [[change.runBot, change.startedBy]] : [])), [[maple, biscuit]]);

  const other = await teamIn(context);
  writeIn(other.path, sessions);
  other.board.setStarter(1, true, 1);
  const cards = createBoard(other.board, () => 1);
  [1, 2].forEach((number) => {
    cards.create(user, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 2, ideaOf: null });
    cards.change(user, key(number), 1, { kind: "approve" });
  });
  other.waits.change(key(2), 1, () => ({ kind: "add" }), 1);
  const { cardPrefix } = other.store.projects()[0] ?? assert.fail("no project");
  const version = String(other.board.card(key(2))?.version);
  assert.match((await runAs(other, "t1", ["card", "start", `${cardPrefix}-2`, "--version", version])).output, /is started for bay, in version \d+\. It waits for other cards, and bay receives it when they are done\.\n$/);
  other.board.setStarter(1, false, 1);
  assert.match((await runAs(other, "t1", ["board", "show", `${cardPrefix}-2`])).output, /ended the run of bay: cancelled, started by ant/);
});
