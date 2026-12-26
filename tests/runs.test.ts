import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Caller } from "../server/core/ports/board.ts";
import { boardText } from "../server/command/board-words.ts";
import { type CardRequest, createBoard } from "../server/core/team/board.ts";
import { createBoardCommand } from "../server/core/team/board-command.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { changeText } from "../web/board/text.ts";
import { noticeText } from "../web/team/restored.ts";
import { createOldTeam, rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const user: Caller = { kind: "user" };
const manager: Caller = { kind: "bot", bot: 2 };
const names = (bot: number) => ["", "maple", "biscuit"][bot] ?? "";
const moves = ["backlog", "todo", "done"] as const;
const move = (to: "doing" | (typeof moves)[number]): CardRequest => ({ kind: "move", place: to, before: null });

const sent = (delivery: number, state: string) =>
  `insert into mark (text, delivery, kind, sending_ms) values ('m${delivery}', ${delivery}, 'message', 1);
  update delivery set state = '${state}', session = 1, mark = 'm${delivery}', sending_ms = 1, ended_ms = ${state === "finished" ? 2 : "null"} where id = ${delivery};`;

async function place(context: TestContext) {
  const folder = temporaryFolder(context);
  const at = join(folder, "team");
  const path = join(at, "team.db");
  const clock = { now: 100 };
  const open = async () => {
    const team = await openTeam({ rules: deliveryRules, folder: at, now: () => clock.now });
    context.after(() => team.close().catch(() => undefined));
    return team;
  };
  const team = await open();
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  ["maple", "biscuit"].forEach((name) => {
    mkdirSync(join(folder, name));
    team.store.createBot({ project: 1, name, agent: "claude", folder: join(folder, name), description: "", reusesFolder: false }, 1);
  });
  team.board.setManager(2, true, 1);
  writeIn(path, "insert into session (bot, opened_ms) values (1, 1)");
  const board = createBoard(team.board, () => clock.now);
  const read = (number: number) => team.board.card({ project: 1, number }) ?? assert.fail(`no card ${number}`);
  const ask = (number: number, request: CardRequest, caller = user) => board.change(caller, { project: 1, number }, read(number).version, request);
  const create = () => {
    const created = board.create(user, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1, ideaOf: null });
    const number = created.kind === "created" ? created.card.number : assert.fail(created.kind);
    ask(number, move("doing"));
    return number;
  };
  const start = (card: number, state = "open", bot = 1) => writeIn(path, `insert into card_run (card, project, bot, card_version, state, started_ms) values (${card}, 1, ${bot}, 2, '${state}', 5)`);
  const send = (run: number, state = "waiting") => {
    writeIn(path, `insert into message (project, author, text, created_ms, run) values (1, 'app', 'the card', 5, ${run}); insert into delivery (message, project, bot) select max(id), 1, 1 from message`);
    if (state !== "waiting") writeIn(path, sent(Number(rowsIn(path, "select max(id) from delivery").flat()), state));
  };
  const runs = () => rowsIn(path, "select state, reason, ended_by from card_run order by id");
  const deliveries = () => rowsIn(path, "select state from delivery order by id").flat();
  const history = (number: number) => team.board.history({ project: 1, number }).map((line) => changeText(line, names));
  return { team, open, path, clock, board, read, ask, create, start, send, runs, deliveries, history };
}

const going = [["open", null, null]];
const cancelled = [["cancelled", "cancelled by the user", "user"]];
const closed = [["cancelled", "question closed by the user", "user"]];

test("a card that the user takes out of Doing or removes ends the run that waits or asks the user, and no other", async (context) => {
  const cases: readonly (readonly [string, string, readonly string[], readonly unknown[], readonly string[]])[] = [
    ["waits", "open", ["waiting"], cancelled, ["cancelled"]],
    ["its reminder waits", "open", ["finished", "waiting"], cancelled, ["finished", "cancelled"]],
    ["asks the user", "needs user", ["finished"], closed, ["finished"]],
    ["is being sent", "open", ["sending"], going, ["sending"]],
    ["works", "open", ["arrived"], going, ["arrived"]],
    ["is in doubt", "open", ["unconfirmed"], going, ["unconfirmed"]],
    ["is in doubt, with another that waits", "open", ["unconfirmed", "waiting"], going, ["unconfirmed", "waiting"]],
    ["waits for its work", "open", ["finished"], going, ["finished"]],
  ];
  for (const [name, state, messages, run, deliveries] of cases) {
    for (const request of [...moves.map(move), { kind: "remove" } as const]) {
      await context.test(`${name}, ${request.kind} ${"place" in request ? request.place : ""}`, async (inner) => {
        const world = await place(inner);
        world.create();
        world.start(1, state);
        messages.forEach((message) => world.send(1, message));
        assert.equal(world.ask(1, request).kind, "changed");
        assert.deepEqual([world.runs(), world.deliveries()], [run, deliveries]);
        if (request.kind === "move") assert.equal(world.read(1).place, request.place);
      });
    }
  }
});

test("a move inside Doing, an edit, a fix and a comment leave the run as it is", async (context) => {
  const { board, create, start, send, ask, runs, deliveries } = await place(context);
  create();
  create();
  start(1);
  send(1);
  assert.deepEqual([ask(1, { kind: "move", place: "doing", before: null }).kind, ask(1, { kind: "edit", title: "New" }).kind, ask(1, { kind: "fix", isFixed: true }).kind, board.comment(user, { project: 1, number: 1 }, "Read").kind], ["changed", "changed", "changed", "commented"]);
  assert.deepEqual([runs(), deliveries()], [going, ["waiting"]]);
});

test("a card that goes back to Doing while a message of its run waits keeps the run", async (context) => {
  const { create, start, send, ask, runs, deliveries, path } = await place(context);
  create();
  start(1);
  send(1, "arrived");
  ask(1, move("todo"));
  writeIn(path, "update delivery set state = 'finished', ended_ms = 9");
  send(1);
  ask(1, move("doing"));
  assert.deepEqual([runs(), deliveries()], [going, ["finished", "waiting"]]);
});

test("the end of a run cancels only its own message", async (context) => {
  const { create, start, send, ask, deliveries, runs, path } = await place(context);
  [create(), create()].forEach((card) => start(card));
  [1, 2].forEach((run) => send(run));
  writeIn(path, "insert into message (project, author, text, created_ms) values (1, 'user', 'hello', 5); insert into delivery (message, project, bot) select max(id), 1, 1 from message");
  ask(1, move("todo"));
  assert.deepEqual([deliveries(), runs()], [["cancelled", "waiting", "waiting"], [...cancelled, ...going]]);
});

test("with an open run no bot moves the card and nobody changes its bot, and the refusal says if it can still be cancelled", async (context) => {
  const { create, start, send, ask, runs, path } = await place(context);
  create();
  start(1);
  send(1);
  const maple: Caller = { kind: "bot", bot: 1 };
  const refused = (canCancel: boolean) => {
    const answer = { kind: "runOpen", canCancel };
    [maple, manager].forEach((bot) => [move("done"), move("doing")].forEach((request) => assert.deepEqual(ask(1, request, bot), answer)));
    [user, maple, manager].forEach((caller) => [2, null].forEach((bot) => assert.deepEqual(ask(1, { kind: "assign", bot }, caller), answer)));
    assert.equal(ask(1, { kind: "assign", bot: 1 }).kind, "unchanged");
  };
  refused(true);
  writeIn(path, sent(1, "arrived"));
  refused(false);
  assert.deepEqual(runs(), going);
  writeIn(path, "update card_run set state = 'done', ended_ms = 9, ended_by = 'bot', after_change = 1, step = 1");
  assert.deepEqual([ask(1, move("todo"), manager).kind, ask(1, { kind: "assign", bot: 2 }).kind], ["changed", "changed"]);
});

test("a removed bot interrupts its open runs, before the line that takes the bot out of the card", async (context) => {
  const { team, create, start, send, runs, deliveries, history } = await place(context);
  create();
  start(1);
  send(1);
  assert.equal(team.store.removeBot(1, 20), "removed");
  assert.deepEqual([runs(), deliveries()], [[["interrupted", "bot removed", "app"]], ["cancelled"]]);
  assert.deepEqual(history(1).slice(-2), ["The run of maple was interrupted", "The app changed the bot from maple to nobody"]);
});

test("a restored copy cancels every open run with its messages, counts the runs, and doesn't offer to send them again", async (context) => {
  const { team, open, path, create, start, send, runs, deliveries } = await place(context);
  [create(), create(), create()].forEach((card) => start(card, card === 3 ? "needs user" : "open"));
  send(1);
  send(2, "arrived");
  await team.close();
  writeIn(path, "update team set is_copy = 1");
  const restored = await open();
  assert.deepEqual([runs(), deliveries()], [[1, 2, 3].map(() => ["cancelled", "restored from a copy", "app"]), ["cancelled", "cancelled"]]);
  assert.deepEqual(rowsIn(path, "select place from card").flat(), ["doing", "doing", "doing"]);
  const [notice] = restored.restores.restores();
  assert.deepEqual(notice, { id: 1, restoredAtMilliseconds: 100, cancelled: 0, inDoubt: 0, cancelledRuns: 3, isSeen: false });
  assert.match(noticeText(notice ?? assert.fail(), 100), /: the work on 3 cards cancelled\. /);
  assert.deepEqual([restored.restores.restoredMessages(1, null, 9), restored.restores.sendRestored(1, 101).kind], [[], "notFound"]);
  assert.equal(changeText(restored.board.history({ project: 1, number: 1 }).at(-1) ?? assert.fail(), names), "The run of maple was cancelled");
});

test("a message of a run that was being sent or in doubt is cancelled by a restored copy too", async (context) => {
  for (const state of ["sending", "unconfirmed"]) {
    const { team, open, path, create, start, send, deliveries } = await place(context);
    create();
    start(1);
    send(1, state);
    await team.close();
    writeIn(path, "update team set is_copy = 1");
    assert.deepEqual([(await open()).restores.restores()[0]?.inDoubt, deliveries()], [0, ["cancelled"]]);
  }
});

test("the history keeps the order in which epics and runs were written after the same change, although the clock goes back at each one", async (context) => {
  const { team, board, clock, create, start, history, path } = await place(context);
  create();
  writeIn(path, "update card set bot = null");
  board.changeEpic(user, 1, { kind: "create", name: "Invoices" });
  const put = (epic: number | null) => {
    clock.now -= 1;
    board.putInEpic(user, { project: 1, number: 1 }, epic);
  };
  const interrupt = (bot: number) => {
    clock.now -= 1;
    start(1, "open", bot);
    assert.equal(team.store.removeBot(bot, clock.now), "removed");
  };
  put(1);
  put(null);
  interrupt(1);
  put(1);
  interrupt(2);
  clock.now -= 1;
  board.changeEpic(user, 1, { kind: "remove", epic: 1 });
  assert.deepEqual(history(1).slice(2), [
    "You put it in the epic Invoices", "You took it out of the epic Invoices", "The run of maple was interrupted", "You put it in the epic Invoices", "The run of biscuit was interrupted", "You removed the epic Invoices, and this card left it",
  ]);
});

test("the end of a run comes after the move that caused it, and says the question or the run that the user closed", async (context) => {
  const { create, start, send, ask, history } = await place(context);
  create();
  start(1, "needs user");
  ask(1, move("done"));
  ask(1, move("doing"));
  start(1);
  send(2);
  ask(1, move("todo"));
  assert.deepEqual(history(1).slice(2), ["You moved it from Doing to Done", "You closed the question of maple", "You moved it from Done to Doing", "You moved it from Doing to To do", "You cancelled the run"]);
});

test("the page and the command show the text of a result and who gave it", async (context) => {
  const { team, path, create, start, history } = await place(context);
  create();
  start(1);
  writeIn(path, "update card_run set state = 'not finished', result_text = 'The test fails', ended_ms = 9, ended_by = 'bot', after_change = 2, step = 1");
  assert.equal(history(1).at(-1), "maple gave a result: not finished");
  const shown = createBoardCommand(team.board, createBoard(team.board, () => 1))(1, { kind: "showCard", card: "ONE-1" });
  assert.match(shown && shown.kind !== "refused" ? boardText(shown) : "", /maple gave a result: not finished\n +Text:\n +\| ?The test fails/);
  writeIn(path, "update card_run set is_wait = 1");
  const waits = createBoardCommand(team.board, createBoard(team.board, () => 1))(1, { kind: "showCard", card: "ONE-1" });
  assert.match(waits && waits.kind !== "refused" ? boardText(waits) : "", /maple gave a result: waiting\n +Text:\n +\| ?The test fails/);
  assert.equal(history(1).at(-1), "maple gave a result: waiting");
});

test("the lines of epics of an older version stay in the order of their numbers, before the runs", async (context) => {
  const migrations = readMigrations();
  const folder = join(temporaryFolder(context), "team");
  const path = createOldTeam(folder, migrations.slice(0, 22));
  writeIn(path, `insert into project (name, card_prefix) values ('one', 'ONE');
    insert into card (project, number, title, position) values (1, 1, 'Example', 1);
    insert into card_change (card, project, author, field, created_ms) values (1, 1, 'user', 'created', 9);
    insert into card_epic_change (card, project, author, previous, value, after_change, created_ms) values (1, 1, 'user', null, 'one', 1, 8), (1, 1, 'user', 'one', 'two', 1, 7), (1, 1, 'user', 'two', null, 1, 6);`);
  const { board, close } = await openTeam({ rules: deliveryRules, folder, now: () => 10 });
  context.after(close);
  assert.deepEqual(board.history({ project: 1, number: 1 }).map(({ source, id }) => `${source} ${id}`), ["change 1", "epic 1", "epic 2", "epic 3"]);
});

test("the mark of the board changes when a run begins and ends", async (context) => {
  const { team, open, path, create, start } = await place(context);
  create();
  const marks = [team.boardPage.revision()];
  start(1);
  marks.push(team.boardPage.revision());
  await team.close();
  writeIn(path, "update team set is_copy = 1");
  marks.push((await open()).boardPage.revision());
  assert.equal(new Set(marks).size, 3);
});

test("the database refuses a second open run of a card, and an end without its time, its author or its place in the history", async (context) => {
  const { path, create, start } = await place(context);
  create();
  start(1);
  assert.throws(() => start(1), /UNIQUE/);
  ["state = 'done'", "ended_ms = 9", "state = 'done', ended_ms = 9, ended_by = 'bot'", "state = 'done', ended_ms = 9, after_change = 1, step = 1"].forEach((change) => assert.throws(() => writeIn(path, `update card_run set ${change}`), /CHECK/));
});
