import assert from "node:assert/strict";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { BotPermissionsAnswer } from "../contract/board.ts";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import type { OpenTeam } from "../server/adapters/sqlite/team.ts";
import { createBoardPage } from "../server/core/team/board-page.ts";
import { botPermissionRoutes, botStartRoutes } from "../server/http/bot-starts.ts";
import type { Answer } from "../server/http/routes.ts";
import { biscuit, cedar, day, key, maple, place } from "./bot-start-world.ts";
import { writeIn } from "./team-folders.ts";

const noStarts = { open: 0, mostOpen: 8, inADay: 0, mostInADay: 40, nextStartAtMilliseconds: null, waiting: 0, running: 0 };

async function permissions(context: TestContext, options: Parameters<typeof place>[1] = {}) {
  const world = await place(context, options);
  const pageOf = ({ board, works, boardPage, store }: OpenTeam) =>
    createBoardPage({ team: "/t/bin/guild", store: board, works, waits: { open: () => assert.fail() }, viewOf: () => assert.fail(), onMessage: () => undefined, identityOf: () => null, command: { path: "/bin", limitMilliseconds: 1 }, pageStore: boardPage, projects: store.projects, botsOf: store.bots, now: () => world.clock.now });
  const answerOf = (routes: typeof botStartRoutes | typeof botPermissionRoutes, bot: number | string, body: unknown = null, team = world.team()) =>
    routes(pageOf(team))[0]?.answer({ parameters: { id: String(bot) }, body } as never) as Answer;
  const shown = (bot = biscuit, team = world.team()) => answerOf(botPermissionRoutes, bot, null, team).body as BotPermissionsAnswer;
  const set = (isStarter: boolean, bot = biscuit) => answerOf(botStartRoutes, bot, { project: 1, isStarter });
  // What the page shows, and what the rule says about a new start at the same moment.
  const both = (number: number) => {
    const { starts } = shown();
    const result = world.start(number);
    return { shown: starts, refused: result.kind === "started" ? null : result };
  };
  return { ...world, answerOf, shown, set, both };
}

test("the page reads what one bot may do and its starts, and a bot without anything has zeros", async (context) => {
  const { team, shown, answerOf, create, started, arrive } = await permissions(context);
  team().board.setManager(cedar, true, 1);
  assert.deepEqual([shown(maple), shown(biscuit), shown(cedar)], [{ isManager: false, isStarter: false, isOperator: false, isOrganizer: false, isModelChanger: false, isRecorder: false, lastOrder: null, starts: noStarts }, { isManager: false, isStarter: true, isOperator: false, isOrganizer: false, isModelChanger: false, isRecorder: false, lastOrder: null, starts: noStarts }, { isManager: true, isStarter: false, isOperator: false, isOrganizer: false, isModelChanger: false, isRecorder: false, lastOrder: null, starts: noStarts }]);
  [create(), create(), create()].forEach(() => undefined);
  [started(1), started(2)].slice(0, 1).forEach(arrive);
  team().waits.change(key(3), 2, () => ({ kind: "add" }), 1);
  started(3);
  assert.deepEqual(shown().starts, { ...noStarts, open: 3, inADay: 3, waiting: 2, running: 1 });
  assert.deepEqual(shown(cedar).starts, noStarts);
  assert.deepEqual(["9", "x", "0", "1.5"].map((bot) => answerOf(botPermissionRoutes, bot).status), [404, 404, 404, 404]);
});

test("at 7 open starts the page and the rule allow another, and at 8 both don't", async (context) => {
  const { create, started, both, shown } = await permissions(context);
  Array.from({ length: 7 }).forEach(() => started(create()));
  const seven = both(create());
  assert.deepEqual([seven.shown.open, seven.shown.mostOpen, seven.refused], [7, 8, null]);
  const eight = both(create());
  assert.deepEqual([eight.shown.open, eight.refused], [8, { kind: "tooManyOpen" }]);
  assert.equal(shown().starts.nextStartAtMilliseconds, null);
});

test("at 39 starts in a day the page and the rule allow another, and at 40 both say the same hour", async (context) => {
  const { clock, create, started, end, both } = await permissions(context);
  const first = clock.now;
  Array.from({ length: 39 }).forEach(() => {
    end(started(create()), "done", "bot");
    clock.now += 1000;
  });
  const thirtyNine = both(create());
  assert.deepEqual([thirtyNine.shown.inADay, thirtyNine.shown.nextStartAtMilliseconds, thirtyNine.refused], [39, null, null]);
  const number = create();
  const forty = both(number);
  assert.deepEqual([forty.shown.inADay, forty.shown.nextStartAtMilliseconds, forty.refused], [40, first + day, { kind: "tooManyInADay", endsAtMilliseconds: first + day }]);

  clock.now = first + day - 1;
  assert.equal(both(number).shown.inADay, 40);
  clock.now = first + day;
  const later = both(number);
  assert.deepEqual([later.shown.inADay, later.shown.nextStartAtMilliseconds, later.refused], [39, null, null]);
});

test("when the clock goes back, the starts that are now in the future count in the page and in the rule", async (context) => {
  const { clock, create, started, end, both } = await permissions(context);
  const first = clock.now;
  Array.from({ length: 40 }).forEach(() => end(started(create()), "done", "bot"));
  clock.now -= 3 * day;
  const { shown, refused } = both(create());
  assert.deepEqual([shown.inADay, shown.nextStartAtMilliseconds, refused], [40, first + day, { kind: "tooManyInADay", endsAtMilliseconds: first + day }]);
});

test("taking the permission back says how many were cancelled and how many go on, and a second time says none", async (context) => {
  const { team, create, started, arrive, set, shown, runs } = await permissions(context, { starters: [biscuit, cedar] });
  Array.from({ length: 5 }).forEach(() => create());
  arrive(started(1));
  [2, 3].forEach((number) => started(number));
  team().waits.change(key(4), 1, () => ({ kind: "add" }), 1);
  started(4);
  started(5, cedar);
  const { starts } = shown();
  assert.deepEqual([starts.waiting, starts.running], [3, 1]);
  assert.deepEqual(set(false), { status: 200, body: { cancelled: 3, goesOn: 1 } });
  const after = runs();
  assert.deepEqual([set(false), runs()], [{ status: 200, body: { cancelled: 0, goesOn: 0 } }, after]);
  assert.deepEqual([shown().isStarter, shown().starts.waiting, shown().starts.running, shown(cedar).starts.waiting], [false, 0, 1, 1]);
});

test("the permission isn't given to a bot that is being removed or was removed, and can be taken back from the first", async (context) => {
  const { path, team, set, shown, answerOf } = await permissions(context);
  writeIn(path, "update bot set removing_ms = 1 where id in (2, 3)");
  assert.deepEqual([set(true, cedar).status, shown(cedar).isStarter], [409, false]);
  assert.deepEqual([set(false).status, shown().isStarter], [200, false]);
  assert.equal(team().store.removeBot(cedar, 7), "removed");
  assert.deepEqual([set(true, cedar).status, answerOf(botPermissionRoutes, cedar).status], [404, 404]);
});

test("the permission stays after a restart and after an update, and only a restored copy opens without it", async (context) => {
  const { root, team, open, restart, shown } = await permissions(context);
  await restart();
  assert.equal(shown().isStarter, true);
  assert.equal((await team().store.copyDaily("2026-12-25")).kind, "made");
  const copy = join(root, "restored");
  mkdirSync(copy, { mode: 0o700 });
  copyFileSync(join(root, "team", "copies", "team-2026-12-25.db"), join(copy, "team.db"));
  assert.equal(shown(biscuit, await open(readMigrations(), copy)).isStarter, false);
  await team().close();
  const next = { number: readMigrations().length + 1, sql: "create table example (id integer primary key) strict;" };
  assert.equal(shown(biscuit, await open([...readMigrations(), next])).isStarter, true);
});
