import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam, type OpenTeam } from "../server/adapters/sqlite/team.ts";
import type { Caller } from "../server/core/ports/board.ts";
import type { TeamRules } from "../server/core/ports/rooms.ts";
import { type CardRequest, createBoard } from "../server/core/team/board.ts";
import { type BotStartRequest, createBotStarts } from "../server/core/team/bot-starts.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { createRuns } from "../server/core/team/run-start.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

export const user: Caller = { kind: "user" };
export const [maple, biscuit, cedar] = [1, 2, 3];
export const day = 24 * 60 * 60_000;
export const key = (number: number) => ({ project: 1, number });
export const inFolder = "1 /work/maple";

export async function place(context: TestContext, { starters = [biscuit], migrations = readMigrations(), rules = deliveryRules as TeamRules } = {}) {
  const root = temporaryFolder(context);
  const folder = join(root, "team");
  const path = join(folder, "team.db");
  const clock = { now: 100 * day };
  const open = async (given = migrations, at = folder): Promise<OpenTeam> => {
    const opened = await openTeam({ rules, folder: at, now: () => clock.now, migrations: given });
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
  starters.forEach((bot) => assert.equal(team.board.setStarter(bot, true, 1).kind, "changed"));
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
    createBotStarts(team.board, () => clock.now, () => inFolder, "/t/bin/guild").start(starter, key(number), { version: read(number).version, check: null, ...changes });
  const started = (number: number, starter = biscuit) => {
    const result = start(number, starter);
    return result.kind === "started" ? result.run : assert.fail(result.kind);
  };
  const startByUser = (number: number) => {
    const { source, id } = team.board.history(key(number)).at(-1) ?? assert.fail("no history");
    const result = createRuns(team.board, () => clock.now, () => inFolder, "/t/bin/guild").start(key(number), { request: crypto.randomUUID(), version: read(number).version, lastLine: { source, id }, check: null, missing: null });
    return result.kind === "started" ? result.run : assert.fail(result.kind);
  };
  const cancelByUser = (number: number, run: number) => assert.equal(team.board.cancelRun(key(number), run, clock.now).kind, "cancelled");
  // The run ends as it would by the app or by the bot, without the terminal.
  const end = (run: number, state: string, by = "app", reason = "example") =>
    writeIn(path, `update card_run set state = '${state === "waiting" ? "not finished" : state}', is_wait = ${Number(state === "waiting")}, ended_by = '${by}', reason = '${reason}', ended_ms = 1, after_change = (select max(id) from card_change where card = card_run.card), step = 1000 + id where id = ${run}; update delivery set state = 'cancelled', ended_ms = 1 where state = 'waiting' and message in (select id from message where run = ${run})`);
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
