import assert from "node:assert/strict";
import { once } from "node:events";
import { copyFileSync, mkdirSync, readFileSync } from "node:fs";
import { type IncomingMessage, request as openRequest } from "node:http";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam, type OpenTeam } from "../server/adapters/sqlite/team.ts";
import type { Caller } from "../server/core/ports/board.ts";
import { runReasons } from "../server/core/ports/runs.ts";
import { type CardRequest, createBoard } from "../server/core/team/board.ts";
import { createBoardPage } from "../server/core/team/board-page.ts";
import { createTeamCommand } from "../server/core/team/command.ts";
import { type BotStartRequest, createBotStarts } from "../server/core/team/bot-starts.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import { botStartRoutes } from "../server/http/bot-starts.ts";
import { startServer } from "../server/http/server.ts";
import { changeText } from "../web/board/text.ts";
import { noWorktrees, resultsOf, runAs, sessions, startsOf, teamIn } from "./command-team.ts";
import { deliveringWorld } from "./delivering-world.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const user: Caller = { kind: "user" };
const [maple, biscuit, cedar] = [1, 2, 3];
const day = 24 * 60 * 60_000;
const names = (bot: number) => ["", "maple", "biscuit", "cedar"][bot] ?? "";
const key = (number: number) => ({ project: 1, number });
const permissions = (file: string) => rowsIn(file, "select bot, name from permission order by bot");
const inFolder = "1 /work/maple";

async function place(context: TestContext, { starters = [biscuit], migrations = readMigrations() } = {}) {
  const root = temporaryFolder(context);
  const folder = join(root, "team");
  const path = join(folder, "team.db");
  const clock = { now: 100 * day };
  const open = async (given = migrations, at = folder): Promise<OpenTeam> => {
    const opened = await openTeam({ rules: deliveryRules, folder: at, now: () => clock.now, migrations: given });
    context.after(() => opened.close().catch(() => undefined));
    return opened;
  };
  let team = await open();
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  ["maple", "biscuit", "cedar"].forEach((name) => {
    mkdirSync(join(root, name));
    team.store.createBot({ project: 1, name, agent: "claude", folder: join(root, name), description: "", reusesFolder: false }, 1);
  });
  writeIn(path, "insert into session (bot, opened_ms) values (1, 1), (2, 1), (3, 1)");
  starters.forEach((bot) => assert.equal(team.board.setStarter(bot, true, 1), "changed"));
  const read = (number: number) => team.board.card(key(number)) ?? assert.fail(`no card ${number}`);
  const board = () => createBoard(team.board, () => clock.now);
  const ask = (number: number, request: CardRequest, caller = user) => assert.equal(board().change(caller, key(number), read(number).version, request).kind, "changed");
  const create = ({ bot = maple as number | null, isApproved = true } = {}) => {
    const created = board().create(user, { project: 1, title: "Example", details: "Do it", doneWhen: "", priority: null, cardKind: null, bot, ideaOf: null });
    const number = created.kind === "created" ? created.card.number : assert.fail(created.kind);
    if (isApproved) ask(number, { kind: "approve" });
    return number;
  };
  const start = (number: number, starter = biscuit, changes: Partial<BotStartRequest> = {}) =>
    createBotStarts(team.board, () => clock.now, () => inFolder, "/t/bin/team").start(starter, key(number), { version: read(number).version, check: null, ...changes });
  const started = (number: number, starter = biscuit) => {
    const result = start(number, starter);
    return result.kind === "started" ? result.run : assert.fail(result.kind);
  };
  const startByUser = (number: number) => {
    const { source, id } = team.board.history(key(number)).at(-1) ?? assert.fail("no history");
    const result = createRuns(team.board, () => clock.now, () => inFolder, "/t/bin/team").start(key(number), { request: crypto.randomUUID(), version: read(number).version, lastLine: { source, id }, check: null, missing: null });
    return result.kind === "started" ? result.run : assert.fail(result.kind);
  };
  const cancelByUser = (number: number, run: number) => assert.equal(team.board.cancelRun(key(number), run, clock.now).kind, "cancelled");
  // The run ends as it would by the app or by the bot, without the terminal.
  const end = (run: number, state: string, by = "app", reason = "example") =>
    writeIn(path, `update card_run set state = '${state}', ended_by = '${by}', reason = '${reason}', ended_ms = 1, after_change = (select max(id) from card_change where card = card_run.card), step = 1000 + id where id = ${run}; update delivery set state = 'cancelled', ended_ms = 1 where state = 'waiting' and message in (select id from message where run = ${run})`);
  const arrive = (run: number) => writeIn(path, `insert into mark (text, delivery, kind, sending_ms, arrived_ms) select 'm' || delivery.id, delivery.id, 'message', 1, 2 from delivery join message on message.id = delivery.message where message.run = ${run}; update delivery set state = 'arrived', session = bot, mark = 'm' || id, sending_ms = 1, arrived_ms = 2 where message in (select id from message where run = ${run})`);
  const line = (column: "backlog" | "todo" | "doing" | "done") => team.board.cards(1, { place: column }).map(({ number }) => number);
  const runs = () => rowsIn(path, "select card, bot, started_by, state from card_run order by id");
  const saved = () => ["card", "card_change", "card_run", "message", "delivery"].map((table) => rowsIn(path, `select * from ${table}`));
  const restart = async () => {
    await team.close();
    team = await open();
  };
  return { root, path, folder, clock, open, team: () => team, read, ask, create, start, started, startByUser, cancelByUser, end, arrive, line, runs, saved, restart };
}

test("a bot with the permission starts an approved card, and approves and changes nothing else", async (context) => {
  const { path, team, create, start, read, line, runs } = await place(context);
  [create(), create()].forEach((number) => assert.equal(start(number).kind, "started"));
  assert.deepEqual([line("doing"), runs(), read(1).approval?.author], [[1, 2], [[1, 1, 2, "open"], [2, 1, 2, "open"]], { kind: "user" }]);
  assert.deepEqual(team().board.history(key(1)).map(({ author, field, value }) => [author.kind, field, value]), [["user", "created", null], ["user", "approval", "yes"], ["bot", "place", "doing"]]);
  const text = String(rowsIn(path, "select text from message where run = 1").flat()[0]);
  assert.match(text, /^The bot biscuit started this card for you, and the user approved its title, details and "done when"\./);
  assert.doesNotMatch(text, /user started/);
});

test("the text says when the bot started its own card, and which bot approved it", async (context) => {
  const { path, team, ask, create, started } = await place(context);
  team().board.setManager(cedar, true, 1);
  ask(create({ bot: biscuit, isApproved: false }), { kind: "approve", reason: "Good" }, { kind: "bot", bot: cedar });
  started(1);
  assert.match(String(rowsIn(path, "select text from message where run = 1").flat()[0]), /^You started this card, and the bot cedar approved its title/);
});

test("each refusal has its own reason and writes nothing", async (context) => {
  const { team, ask, create, start, saved, startByUser, cancelByUser } = await place(context, { starters: [biscuit] });
  const refused = (number: number, kind: string, ...more: [starter?: number, changes?: Partial<BotStartRequest>]) => {
    const before = saved();
    assert.equal(start(number, ...more).kind, kind);
    assert.deepEqual(saved(), before, kind);
  };
  refused(create(), "mayNotStart", cedar);
  refused(1, "stale", biscuit, { version: 9 });
  refused(create({ bot: null }), "noBot");
  refused(create({ isApproved: false }), "withoutApproval");
  const changed = create();
  ask(changed, { kind: "edit", title: "Another" });
  refused(changed, "changedAfterApproval");
  const fixed = create();
  ask(fixed, { kind: "fix", isFixed: true });
  refused(fixed, "fixed");
  const done = create();
  ask(done, { kind: "move", place: "done", before: null });
  refused(done, "alreadyDone");
  const open = create();
  assert.equal(start(open).kind, "started");
  refused(open, "alreadyStarted");
  const stopped = create();
  ask(stopped, { kind: "move", place: "todo", before: null });
  cancelByUser(stopped, startByUser(stopped));
  refused(stopped, "onlyUserStarts");
  assert.equal(team().waits.change(key(1), 2, () => ({ kind: "add" }), 1), "changed");
  refused(1, "waitsForCards");
});

test("a card approved only by the bot that starts it is refused, and another one with the permission starts it", async (context) => {
  const { team, ask, create, start } = await place(context, { starters: [biscuit, cedar] });
  team().board.setManager(biscuit, true, 1);
  ask(create({ isApproved: false }), { kind: "approve", reason: "Good" }, { kind: "bot", bot: biscuit });
  assert.equal(start(1).kind, "approvedByStarter");
  assert.equal(start(1, cedar).kind, "started");
});

test("a card whose approval the user took back starts by a bot only with a new approval of the user", async (context) => {
  const { team, ask, create, start } = await place(context);
  team().board.setManager(cedar, true, 1);
  const byBot: Caller = { kind: "bot", bot: cedar };
  ask(create({ isApproved: false }), { kind: "approve", reason: "Good" }, byBot);
  ask(1, { kind: "unapprove" });
  assert.equal(start(1).kind, "withoutApproval");
  ask(1, { kind: "approve", reason: "Good again" }, byBot);
  assert.equal(start(1).kind, "approvalTakenByUser");
  ask(1, { kind: "approve" });
  assert.equal(start(1).kind, "started");
});

test("a bot that is being removed starts nothing", async (context) => {
  const { path, create, start } = await place(context);
  create();
  writeIn(path, `update bot set removing_ms = 1 where id = ${biscuit}`);
  assert.equal(start(1).kind, "botBeingRemoved");
});

test("starting cards and managing the board are two permissions, and neither gives the other", async (context) => {
  const { team, create, start, read } = await place(context);
  team().board.setManager(cedar, true, 1);
  create({ isApproved: false });
  assert.deepEqual(team().board.managers(1), [cedar]);
  assert.equal(createBoard(team().board, () => 1).change({ kind: "bot", bot: biscuit }, key(1), read(1).version, { kind: "approve", reason: "Good" }).kind, "onlyManager");
  assert.equal(start(create(), cedar).kind, "mayNotStart");
  const before = team().boardPage.revision();
  team().board.setStarter(cedar, true, 1);
  assert.notEqual(team().boardPage.revision(), before);
  team().board.setManager(cedar, false, 1);
  assert.equal(start(2, cedar).kind, "started");
});

test("the Check that the bot gives has to be the present one, and one that isn't confirmed is refused", async (context) => {
  const { team, create, start } = await place(context);
  create();
  const save = (folderIdentity: string) => assert.equal(team().checks.save(key(1), team().board.check(key(1))?.id ?? null, { command: "true", folder: "/work/maple", folderIdentity, allowsWorktree: false }, 1), "saved");
  save("2 /work/maple");
  assert.equal(start(1).kind, "checkChanged");
  assert.equal(start(1, biscuit, { check: 1 }).kind, "checkNotConfirmed");
  save(inFolder);
  assert.equal(start(1, biscuit, { check: 1 }).kind, "checkChanged");
  assert.equal(start(1, biscuit, { check: 2 }).kind, "started");
});

test("a card that asks the user waits for the answer", async (context) => {
  const { path, create, started, start } = await place(context);
  const run = started(create());
  writeIn(path, `update card_run set state = 'needs user' where id = ${run}`);
  assert.equal(start(1).kind, "asksUser");
});

test("a card that the user put back in Backlog starts by a bot only after the user moves or starts it", async (context) => {
  const { ask, create, start, startByUser, end, team } = await place(context);
  team().board.setManager(cedar, true, 1);
  const move = (column: "backlog" | "todo" | "doing", caller: Caller = user) => ask(1, { kind: "move", place: column, before: null }, caller);
  const byBot: Caller = { kind: "bot", bot: cedar };
  create();
  move("todo");
  move("backlog");
  move("doing", byBot);
  assert.equal(start(1).kind, "onlyUserStarts");
  end(startByUser(1), "failed");
  move("todo", byBot);
  assert.equal(start(1).kind, "started");

  create();
  ask(2, { kind: "move", place: "todo", before: null });
  ask(2, { kind: "move", place: "backlog", before: null });
  ask(2, { kind: "move", place: "todo", before: null });
  assert.equal(start(2).kind, "started");
});

test("a turn that the user stopped, or a wait that the user gave up, leaves the card to the user and isn't a failure", async (context) => {
  const { create, start, started, startByUser, end } = await place(context);
  [["interrupted", "stopped"], ["failed", "the user gave up: the limit of the plan"]].forEach(([state = "", reason = ""]) => {
    const number = create();
    end(started(number), "failed");
    end(started(number), "failed");
    end(started(number), state, "app", reason);
    assert.equal(start(number).kind, "onlyUserStarts");
    end(startByUser(number), "done", "bot");
    assert.equal(start(number).kind, "started");
  });
});

test("a run that was open when the user put the card back in Backlog doesn't let a bot start it", async (context) => {
  const { ask, create, start, startByUser, arrive, end } = await place(context);
  create();
  const run = startByUser(1);
  arrive(run);
  ask(1, { kind: "move", place: "backlog", before: null });
  end(run, "failed");
  assert.equal(start(1).kind, "onlyUserStarts");
});

test("a bot has at most 8 open cards that it started, also after a restart", async (context) => {
  const { create, start, started, startByUser, end, restart } = await place(context);
  startByUser(create());
  const runs = Array.from({ length: 8 }, () => started(create()));
  const next = create();
  assert.equal(start(next).kind, "tooManyOpen");
  await restart();
  assert.equal(start(next).kind, "tooManyOpen");
  end(runs[0] ?? 0, "done", "bot");
  assert.equal(start(next).kind, "started");
});

test("a bot starts at most 20 cards in 24 hours, also after a restart and when the clock goes back", async (context) => {
  const { clock, team, create, start, started, restart } = await place(context, { starters: [biscuit, cedar] });
  const first = clock.now;
  Array.from({ length: 20 }).forEach(() => {
    const run = started(create());
    clock.now += 1000;
    // Cancelled before the bot received it: it counts in the day.
    assert.equal(team().board.cancelRun(key(run), run, clock.now).kind, "cancelled");
  });
  const next = create();
  const refusal = { kind: "tooManyInADay", endsAtMilliseconds: first + day };
  assert.deepEqual(start(next), refusal);
  await restart();
  assert.deepEqual(start(next), refusal);
  clock.now = first - day;
  assert.deepEqual(start(next), refusal);
  clock.now = first + day - 1;
  assert.deepEqual(start(next), refusal);
  assert.equal(start(create(), cedar).kind, "started");
  clock.now = first + day;
  assert.equal(start(next).kind, "started");
});

test("after 3 failures in a row only the user starts the card, and a cancelled run neither counts nor clears", async (context) => {
  const { create, start, started, startByUser, end, restart } = await place(context);
  create();
  ["failed", "cancelled", "interrupted", "not finished"].forEach((state) => end(started(1), state));
  assert.equal(start(1).kind, "tooManyFailures");
  await restart();
  assert.equal(start(1).kind, "tooManyFailures");
  end(startByUser(1), "failed");
  end(started(1), "failed");
  end(started(1), "failed");
  assert.equal(start(1).kind, "tooManyFailures");

  create();
  ["failed", "failed", "done", "failed", "failed"].forEach((state) => end(started(2), state));
  assert.equal(start(2).kind, "started");
});

test("two starts at the same time make one run", async (context) => {
  const { create, start, runs, read } = await place(context, { starters: [biscuit, cedar] });
  create();
  const { version } = read(1);
  assert.deepEqual([start(1, biscuit, { version }).kind, start(1, cedar, { version }).kind], ["started", "stale"]);
  assert.equal(start(1, cedar).kind, "alreadyStarted");
  assert.equal(runs().length, 1);
});

test("a failed message of the card leaves the Inbox when the bot starts it again, and stays when the start is refused", async (context) => {
  const { path, create, start, started, arrive, end } = await place(context);
  const run = started(create());
  arrive(run);
  end(run, "failed");
  writeIn(path, "update delivery set state = 'failed', ended_ms = 1");
  const isSeen = () => rowsIn(path, "select inbox_done_ms is not null from delivery where id = 1");
  assert.equal(start(1, cedar).kind, "mayNotStart");
  assert.deepEqual(isSeen(), [[0]]);
  started(1);
  assert.deepEqual(isSeen(), [[1]]);
});

test("taking the permission back cancels what waits, and leaves what the bot received and what the user started", async (context) => {
  const { path, team, create, ask, start, started, startByUser, arrive, line, runs } = await place(context);
  [1, 2, 3, 4].forEach(() => create());
  ask(1, { kind: "move", place: "todo", before: null });
  ask(2, { kind: "move", place: "todo", before: null });
  started(1);
  arrive(started(3));
  startByUser(4);
  assert.equal(team().board.setStarter(biscuit, false, 7), "changed");
  assert.deepEqual([line("todo"), line("doing")], [[1, 2], [3, 4]]);
  assert.deepEqual(runs(), [[1, 1, 2, "cancelled"], [3, 1, 2, "open"], [4, 1, null, "open"]]);
  assert.deepEqual(rowsIn(path, "select state, reason from delivery order by id"), [["cancelled", "the bot that started the card lost the permission"], ["arrived", null], ["waiting", null]]);
  assert.deepEqual(rowsIn(path, "select reason, ended_by, ended_ms from card_run where id = 1"), [[runReasons.startTakenBack, "app", 7]]);
  assert.deepEqual(team().board.history(key(1)).map((change) => changeText(change, names)).slice(-1), ["The app moved it from Doing to To do"]);
  assert.deepEqual(team().works.works({ project: 1, card: 1 }), []);
  assert.equal(start(2).kind, "mayNotStart");
  team().board.setStarter(biscuit, true, 8);
  assert.equal(start(1).kind, "started");
});

test("cards that a bot started in any order go back to the places that they left", async (context) => {
  const { team, create, ask, started, line } = await place(context);
  [1, 2, 3, 4].forEach(() => ask(create(), { kind: "move", place: "todo", before: null }));
  for (const order of [[3, 2, 1], [1, 2, 3], [2, 4, 1]]) {
    order.forEach((number) => started(number));
    team().board.setStarter(biscuit, false, 7);
    assert.deepEqual(line("todo"), [1, 2, 3, 4], order.join(" "));
    team().board.setStarter(biscuit, true, 8);
  }
});

test("a start whose message returned to the queue after the permission was taken back is cancelled", async (context) => {
  const { path, team, create, started, arrive, line, runs } = await place(context);
  arrive(started(create()));
  writeIn(path, "update delivery set state = 'sending', arrived_ms = null; update mark set arrived_ms = null");
  team().board.setStarter(biscuit, false, 7);
  assert.equal(team().queue.giveUpLostStarts(8), false);
  assert.deepEqual(runs(), [[1, 1, 2, "open"]]);
  writeIn(path, "update delivery set state = 'waiting', session = null, mark = null, sending_ms = null; update mark set refused_ms = 8");
  assert.equal(team().queue.giveUpLostStarts(8), true);
  assert.equal(team().queue.giveUpLostStarts(9), false);
  assert.deepEqual([runs(), line("backlog")], [[[1, 1, 2, "cancelled"]], [1]]);
});

// biscuit started card 1 of maple, and its message waits.
async function startedInTheQueue(context: TestContext) {
  const world = await deliveringWorld(context, ["maple", "biscuit"]);
  const { board } = world.team();
  board.setStarter(biscuit, true, 1);
  const cards = createBoard(board, () => 1);
  cards.create(user, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: maple, ideaOf: null });
  assert.equal(cards.change(user, key(1), 1, { kind: "approve" }).kind, "changed");
  assert.equal(createBotStarts(board, () => 1, () => null, "/t/bin/team").start(biscuit, key(1), { version: 2, check: null }).kind, "started");
  return { ...world, run: () => world.rows("select state, reason from card_run") };
}

test("a message that hc refuses after the permission was taken back is never typed again", async (context) => {
  const world = await startedInTheQueue(context);
  world.terminals.onSend = async () => {
    world.team().board.setStarter(biscuit, false, 2);
    return { kind: "refused", reason: "notIdle" };
  };
  await world.look(maple);
  assert.equal(world.terminals.sent.length, 1);
  await world.advance(60_000);
  await world.look(maple);
  assert.deepEqual([world.terminals.sent.length, world.run(), world.team().board.card(key(1))?.place], [1, [["cancelled", runReasons.startTakenBack]], "backlog"]);
});

test("the open pages are told when the queue cancels a start and sends nothing", async (context) => {
  const world = await startedInTheQueue(context);
  world.status(maple, "working");
  await world.look(maple);
  world.write("delete from permission");
  const before = world.changes();
  await world.look(maple);
  assert.deepEqual([world.changes() - before, world.terminals.sent.length, world.run()], [1, 0, [["cancelled", runReasons.startTakenBack]]]);
});

test("a start by the command and taking the permission back wake the queue", async (context) => {
  const world = await deliveringWorld(context, ["maple", "biscuit"]);
  const { store, sessions: open, board, notes, rooms, works, boardPage } = world.team();
  world.terminals.change("t2", { processId: process.pid });
  const told = { queue: 0 };
  const changed = () => void (told.queue += 1);
  const command = createTeamCommand({ team: "/t/bin/team", store, sessions: open, board, notes, results: resultsOf(board), starts: startsOf(board), worktrees: noWorktrees, rooms, terminals: world.terminals, processes: { parents: async (id) => [id] }, now: () => 1, queue: { whyWaits: world.queue().whyWaits, changed } });
  const page = createBoardPage({ team: "/t/bin/team", store: board, works, waits: { open: () => assert.fail() }, viewOf: () => assert.fail(), onMessage: changed, identityOf: () => null, command: { path: "/bin", limitMilliseconds: 1 }, pageStore: boardPage, projects: store.projects, botsOf: store.bots, now: () => 1 });
  assert.equal(page.setStarter(1, biscuit, true), "changed");
  page.create({ project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: maple, ideaOf: null });
  told.queue = 0;
  const start = (version: number) => command(process.pid, { kind: "startCard", card: "ONE-1", version, check: null });
  assert.deepEqual([(await start(1)).kind, told.queue], ["refused", 0]);
  page.change(key(1), 1, { kind: "approve" });
  told.queue = 0;
  assert.deepEqual([(await start(2)).kind, told.queue], ["cardStarted", 1]);
  assert.deepEqual([page.setStarter(1, biscuit, false), told.queue], ["changed", 2]);
});

test("removing the bot that has the permission cancels what it started and still waits", async (context) => {
  const { path, team, create, started, arrive, line, runs } = await place(context);
  [1, 2].forEach(() => create());
  create({ bot: biscuit });
  started(1);
  arrive(started(2));
  started(3);
  assert.equal(team().store.removeBot(biscuit, 7), "removed");
  assert.deepEqual([line("backlog"), line("doing"), runs()], [[1, 3], [2], [[1, 1, 2, "cancelled"], [2, 1, 2, "open"], [3, 2, 2, "cancelled"]]]);
  assert.deepEqual(rowsIn(path, "select * from permission"), []);
});

test("an update gives the permission to nobody and keeps who manages the board", async (context) => {
  const older = readMigrations().filter(({ sql }) => !sql.includes("start cards"));
  const { path, team, open, create } = await place(context, { starters: [], migrations: older.slice(0, readMigrations().findIndex(({ sql }) => sql.includes("start cards"))) });
  team().board.setManager(cedar, true, 5);
  create();
  await team().close();
  await open(readMigrations());
  assert.deepEqual(rowsIn(path, "select bot, name, given_ms from permission"), [[cedar, "manage the board", 5]]);
});

test("a restored copy has no bot that starts cards, and keeps who manages the board", async (context) => {
  const { root, path, team, open } = await place(context);
  team().board.setManager(cedar, true, 5);
  const { copyDaily } = team().store;
  assert.equal((await copyDaily("2026-12-25")).kind, "made");
  const copy = join(root, "restored");
  mkdirSync(copy, { mode: 0o700 });
  copyFileSync(join(root, "team", "copies", "team-2026-12-25.db"), join(copy, "team.db"));
  await open(readMigrations(), copy);
  assert.deepEqual([permissions(path), permissions(join(copy, "team.db"))], [[[biscuit, "start cards"], [cedar, "manage the board"]], [[cedar, "manage the board"]]]);
});

test("the route of the permission asks for the token, needs a bot of the project, and is closed in the server", async (context) => {
  const { team, clock, start, create, runs } = await place(context, { starters: [] });
  let told = 0;
  const { board } = team();
  const page = { setStarter: (project: number, bot: number, isStarter: boolean) => (project === 1 && bot <= cedar ? ((told += 1), board.setStarter(bot, isStarter, clock.now)) : "notFound") };
  const token = "t".repeat(43);
  const origin = "http://127.0.0.1:4317";
  const server = await startServer({ port: 0, access: { allowedOrigins: [origin], token }, page: new Map(), routes: botStartRoutes(page), sockets: [], log: () => undefined });
  context.after(() => server.close());
  const ask = async (bot: string, body: unknown, headers: Readonly<Record<string, string>> = { Authorization: `Bearer ${token}`, Origin: origin }) => {
    const sent = openRequest({ host: server.address, port: server.port, path: `/api/board/bots/${bot}/starter`, method: "POST", headers: { "Content-Type": "application/json", ...headers, Host: "127.0.0.1:4317" } });
    sent.end(JSON.stringify(body));
    const [response] = (await once(sent, "response")) as [IncomingMessage];
    response.resume();
    return response.statusCode;
  };
  const given = { project: 1, isStarter: true };
  assert.deepEqual([await ask("2", given, { Origin: origin }), await ask("2", given, { Authorization: `Bearer ${token}` }), told], [401, 403, 0]);
  assert.deepEqual([await ask("2", { project: 1 }), await ask("x", given), await ask("9", given), told], [400, 404, 404, 0]);
  assert.equal(await ask("2", given), 204);
  assert.equal(start(create()).kind, "started");
  assert.equal(await ask("2", { ...given, isStarter: false }), 204);
  assert.deepEqual(runs(), [[1, 1, 2, "cancelled"]]);
  assert.doesNotMatch(readFileSync(new URL("../server/main.ts", import.meta.url), "utf8"), /botStartRoutes/);
});

test("the command starts a card as the bot of its terminal, and says the reason of a refusal", async (context) => {
  const team = await teamIn(context);
  writeIn(team.path, sessions);
  const created = createBoard(team.board, () => 1).create(user, { project: 1, title: "Example", details: "", doneWhen: "", priority: null, cardKind: null, bot: 2, ideaOf: null });
  const { cardPrefix } = team.store.projects()[0] ?? assert.fail("no project");
  const card = `${cardPrefix}-${created.kind === "created" ? created.card.number : 0}`;
  assert.deepEqual(await runAs(team, "t1", ["card", "start", card, "--version", "1"]), { code: 1, output: "", errors: "Your bot doesn't have the permission to start cards, which only the user gives. Nothing was started.\n" });
  team.board.setStarter(1, true, 1);
  assert.match((await runAs(team, "t1", ["card", "start", card, "--version", "1"])).errors, /^This card isn't approved\..* Nothing was started\.\n$/);
  assert.equal(createBoard(team.board, () => 1).change(user, key(1), 1, { kind: "approve" }).kind, "changed");
  assert.match((await runAs(team, "t1", ["card", "start", card, "--version", "1"])).errors, /^The card changed after the version that you gave\./);
  assert.match((await runAs(team, "t1", ["card", "start", "OTHER-1", "--version", "2"])).errors, /^There is no card OTHER-1 in this project\./);
  assert.match((await runAs(team, "t1", ["card", "start", card, "--version", "2", "--check", "7"])).errors, /^The Check of this card isn't the one/);
  assert.deepEqual(await runAs(team, "t1", ["card", "start", card, "--version", "2"]), { code: 0, output: `${card} is started for bay, in version 3.\n`, errors: "" });
  assert.deepEqual(rowsIn(team.path, "select bot, started_by from card_run"), [[2, 1]]);
  assert.equal((await runAs(team, "t1", ["card", "start", card, "--version", "0"])).code, 2);
  assert.equal((await runAs(team, "t1", ["card", "start", card])).code, 2);
});
