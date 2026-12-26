import assert from "node:assert/strict";
import { once } from "node:events";
import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { ChosenLook } from "../server/core/ports/store.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { socketPathOf } from "../server/http/command.ts";
import { runAs, sessions, teamIn } from "./command-team.ts";
import { deliveringWorld } from "./delivering-world.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const day = "2026-12-25";
const lookOf = (version: number, chosenClass: string | null = null, color: string | null = null) => ({ version, class: chosenClass, color });

async function place(context: TestContext) {
  const root = temporaryFolder(context);
  const folder = join(root, "team");
  mkdirSync(join(root, "ant"));
  const open = async (migrations = readMigrations()) => {
    const team = await openTeam({ folder, rules: deliveryRules, now: () => 1, migrations });
    context.after(() => team.close().catch(() => undefined));
    return team;
  };
  const create = ({ store }: Awaited<ReturnType<typeof open>>, look: ChosenLook = {}) => {
    store.createProject({ name: "one", cardPrefix: "ONE" });
    assert.equal(store.createBot({ project: 1, name: "ant", agent: "claude", folder: join(root, "ant"), description: "", reusesFolder: false, ...look }, 1).kind, "created");
  };
  return { root, folder, path: join(folder, "team.db"), open, create };
}

test("a bot begins without a class and a color, or with the ones of its creation, and a choice stays after a restart", async (context) => {
  const { open, create } = await place(context);
  const team = await open();
  create(team);
  assert.deepEqual(team.store.bots(1)[0]?.look, lookOf(1));
  assert.deepEqual(team.store.chooseLook(1, 1, { class: "druid" }), { kind: "chosen", version: 2 });
  assert.deepEqual(team.store.chooseLook(1, 2, { color: "chalk" }), { kind: "chosen", version: 3 });
  await team.close();
  assert.deepEqual((await open()).store.bots(1)[0]?.look, lookOf(3, "druid", "chalk"));

  const other = await place(context);
  const second = await other.open();
  other.create(second, { class: "bard", color: "teal" });
  assert.deepEqual(second.store.bots(1)[0]?.look, lookOf(1, "bard", "teal"));
});

test("a choice made over an older one is refused, also when the look came back to the same", async (context) => {
  const { open, create } = await place(context);
  const team = await open();
  const { store } = team;
  create(team);
  store.chooseLook(1, 1, { class: "mage", color: "red" });
  store.chooseLook(1, 2, { class: "rogue" });
  store.chooseLook(1, 3, { class: "mage" });
  assert.deepEqual(store.chooseLook(1, 2, { color: "blue" }), { kind: "lookChanged" });
  assert.deepEqual(store.bots(1)[0]?.look, lookOf(4, "mage", "red"));
  store.removeBot(1, 9);
  assert.deepEqual([store.chooseLook(1, 4, { color: "blue" }), store.chooseLook(9, 1, { color: "blue" })], [{ kind: "notFound" }, { kind: "notFound" }]);
});

test("a class that this version doesn't know opens, and stays when only the color changes", async (context) => {
  const { open, create, path } = await place(context);
  const team = await open();
  create(team);
  await team.close();
  writeIn(path, "update bot set class = 'gardener'");
  const { store } = await open();
  store.chooseLook(1, 1, { color: "lime" });
  assert.deepEqual(rowsIn(path, "select class, color from bot"), [["gardener", "lime"]]);
});

test("a database from before opens without a choice for any bot", async (context) => {
  const { root, path, open } = await place(context);
  const old = await open(readMigrations().slice(0, 38));
  old.store.createProject({ name: "one", cardPrefix: "ONE" });
  await old.close();
  writeIn(path, `insert into bot (project, name, agent, folder, created_ms) values (1, 'ant', 'claude', '${join(root, "ant")}', 1)`);
  assert.deepEqual((await open()).store.bots(1).map(({ look }) => look), [lookOf(1)]);
});

test("a restored copy brings the choices that it had", async (context) => {
  const { folder, path, open, create } = await place(context);
  const team = await open();
  create(team, { class: "smith", color: "brown" });
  assert.equal((await team.store.copyDaily(day)).kind, "made");
  team.store.chooseLook(1, 1, { class: "bard", color: "pink" });
  await team.close();
  ["team.db-wal", "team.db-shm"].forEach((name) => rmSync(join(folder, name), { force: true }));
  copyFileSync(join(folder, "copies", `team-${day}.db`), path);
  assert.deepEqual((await open()).store.bots(1)[0]?.look, lookOf(1, "smith", "brown"));
});

test("a bot without the permission can't choose a class, not even one that manages the board, and only guild team names it", async (context) => {
  const team = await teamIn(context);
  writeIn(team.path, sessions);
  assert.equal(team.store.chooseLook(1, 1, { class: "druid", color: "chalk" }).kind, "chosen");
  assert.equal(team.board.setManager(1, true, 1), "changed");
  const ask = async (path: string, body: object) => {
    const sent = request({ socketPath: socketPathOf(team.folder), path, method: "POST" });
    sent.end(JSON.stringify(body));
    const [response] = await once(sent, "response");
    response.resume();
    return response.statusCode;
  };
  assert.deepEqual([await ask("/api/team/bots/1/look", { version: 2, class: "mage" }), await ask("/command", { action: { kind: "look", version: 2, class: "mage" } })], [404, 400]);
  assert.notEqual((await runAs(team, "t1", ["look", "mage"])).code, 0);
  assert.equal((await runAs(team, "t1", ["team", "look", "ant", "--version", "2", "--class", "mage"])).code, 1);
  assert.deepEqual(team.store.bots(1)[0]?.look, lookOf(2, "druid", "chalk"));
  const listed = await runAs(team, "t2", ["bots"]);
  assert.match(listed.output, /ant/);
  assert.doesNotMatch(listed.output, /druid|chalk/);
});

test("a message to a bot doesn't have its class or its color", async (context) => {
  const world = await deliveringWorld(context);
  world.team().store.chooseLook(1, 1, { class: "druid", color: "chalk" });
  world.queue().write({ request: "0f0e0d0c-0b0a-4908-8706-050403020100", project: 1, to: [1], text: "hello", quoted: null });
  await world.settle();
  assert.match(world.terminals.sent[0]?.text ?? "", /hello/);
  assert.doesNotMatch(world.terminals.sent[0]?.text ?? "", /druid|chalk/);
});
