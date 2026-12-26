import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Pinned } from "../server/core/ports/store.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import type { Answer } from "../server/http/routes.ts";
import { teamRoutes } from "../server/http/team.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

async function place(context: TestContext) {
  const root = temporaryFolder(context);
  const folder = join(root, "team");
  const open = async (migrations = readMigrations()) => {
    const team = await openTeam({ folder, rules: deliveryRules, now: () => 1, migrations });
    context.after(() => team.close().catch(() => undefined));
    return team;
  };
  const team = await open();
  const create = (project: number, ...names: readonly string[]) =>
    names.forEach((name) => {
      mkdirSync(join(root, name));
      assert.equal(team.store.createBot({ project, name, agent: "claude", folder: join(root, name), description: "", reusesFolder: false }, 1).kind, "created");
    });
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  create(1, "ant", "bay", "cod", "elm");
  const pinned = ({ store } = team, project = 1) =>
    store
      .bots(project)
      .flatMap(({ id, pinnedAtMilliseconds: at }) => (at === null ? [] : [{ id, at }]))
      .toSorted((one, other) => one.at - other.at)
      .map(({ id }) => id);
  return { team, store: team.store, path: join(folder, "team.db"), open, create, pinned };
}

test("the pinned bots are in the order of the pins, also after a restart and when the clock goes back", async (context) => {
  const { team, store, open, pinned } = await place(context);
  assert.deepEqual(pinned(), []);
  assert.deepEqual([store.pinBot(3, 50), store.pinBot(1, 50), store.pinBot(2, 10)], ["pinned", "pinned", "pinned"]);
  assert.deepEqual(pinned(), [3, 1, 2]);
  await team.close();
  assert.deepEqual(pinned(await open()), [3, 1, 2]);
});

test("a fourth is refused, and each project has its own three", async (context) => {
  const { store, create, pinned } = await place(context);
  assert.deepEqual([store.pinBot(1, 1), store.pinBot(2, 2), store.pinBot(3, 3)], ["pinned", "pinned", "pinned"]);
  assert.deepEqual([store.pinBot(4, 4), store.pinBot(4, 4)], ["tooManyPinned", "tooManyPinned"]);
  assert.deepEqual(pinned(), [1, 2, 3]);
  store.createProject({ name: "two", cardPrefix: "TWO" });
  create(2, "fir");
  assert.equal(store.pinBot(5, 5), "pinned");
  assert.deepEqual([pinned(), pinned(undefined, 2)], [[1, 2, 3], [5]]);
});

test("the same request twice changes nothing, and an unpinned bot goes to the end when it is pinned again", async (context) => {
  const { store, pinned } = await place(context);
  [1, 2, 3].forEach((bot) => store.pinBot(bot, bot));
  assert.equal(store.pinBot(1, 9), "pinned");
  assert.deepEqual(pinned(), [1, 2, 3]);
  assert.deepEqual([store.unpinBot(1), store.unpinBot(1)], ["unpinned", "unpinned"]);
  assert.deepEqual(pinned(), [2, 3]);
  store.pinBot(1, 9);
  assert.deepEqual(pinned(), [2, 3, 1]);
});

test("a removed bot loses its pin and leaves its place to another, and one that is being removed can't be pinned", async (context) => {
  const { store, path, pinned } = await place(context);
  [1, 2, 3].forEach((bot) => store.pinBot(bot, bot));
  assert.equal(store.removeBot(2, 9), "removed");
  assert.deepEqual(rowsIn(path, "select pinned_ms from bot where id = 2"), [[null]]);
  assert.deepEqual([store.pinBot(2, 10), store.unpinBot(2), store.pinBot(9, 10), store.unpinBot(9)], ["notFound", "notFound", "notFound", "notFound"]);
  writeIn(path, "update bot set removing_ms = 1 where id = 4");
  assert.equal(store.pinBot(4, 10), "beingRemoved");
  writeIn(path, "update bot set removing_ms = null where id = 4");
  assert.equal(store.pinBot(4, 10), "pinned");
  assert.deepEqual(pinned(), [1, 3, 4]);
});

test("the routes give each result its answer", () => {
  let result: Pinned = "pinned";
  const asked: unknown[] = [];
  const team = { pin: (bot: number) => (asked.push(["pin", bot]), result), unpin: (bot: number) => (asked.push(["unpin", bot]), result === "notFound" ? "notFound" : "unpinned") };
  const routes = teamRoutes(team as never, {} as never);
  const send = (action: string, id = "7") => {
    const route = routes.find(({ pattern }) => pattern === `/api/team/bots/:id/${action}`) ?? assert.fail(action);
    const { status, body } = route.answer({ parameters: { id }, body: undefined } as never) as Answer;
    return [status, (body as { error: { code: string } } | undefined)?.error.code];
  };
  assert.deepEqual([send("pin"), send("unpin"), asked], [[204, undefined], [204, undefined], [["pin", 7], ["unpin", 7]]]);
  const refusals: readonly (readonly [Pinned, number, string])[] = [["tooManyPinned", 409, "too_many_pinned"], ["beingRemoved", 409, "being_removed"], ["botArchived", 409, "bot_archived"], ["notFound", 404, "bot_not_found"]];
  for (const [kind, status, code] of refusals) {
    result = kind;
    assert.deepEqual(send("pin"), [status, code]);
  }
  assert.deepEqual([send("unpin"), send("pin", "x"), send("unpin", "0")], [[404, "bot_not_found"], [404, "bot_not_found"], [404, "bot_not_found"]]);
  assert.equal(asked.length, 7);
});
