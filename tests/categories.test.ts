import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdirSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { ProjectCategories } from "../server/core/ports/categories.ts";
import { createBoard } from "../server/core/team/board.ts";
import { graceAfterStart } from "../server/core/team/room-loop.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { socketPathOf } from "../server/http/command.ts";
import { reply, started } from "./card-world.ts";
import { runAs, sessions, type Team, teamIn } from "./command-team.ts";
import { complete } from "./delivering-world.ts";
import { writeInRoom } from "./room-messages.ts";
import { temporaryFolder, writeIn } from "./team-folders.ts";

const saved = (version: number) => ({ kind: "saved", version });
const created = (version: number, id: number) => ({ kind: "saved", version, id });
const refused = (kind: string) => ({ kind });
const first = ({ store }: Pick<Team, "store">): ProjectCategories => store.categories()[0] ?? assert.fail("no project");
const names = (team: Pick<Team, "store">) => first(team).categories.map(({ name }) => name);

// Project 1 has the bots 1, 2 and 3, and project 2 has the bot 4.
async function withCategories(context: TestContext, ...given: readonly string[]) {
  const team = await teamIn(context);
  given.forEach((name, index) => assert.deepEqual(team.store.createCategory(1, index + 1, name), created(index + 2, index + 1)));
  return team;
}

test("a project begins without categories, and a new one goes to the end", async (context) => {
  const team = await withCategories(context);
  assert.deepEqual(team.store.categories(), [{ project: 1, version: 1, categories: [] }, { project: 2, version: 1, categories: [] }]);
  assert.deepEqual(team.store.createCategory(1, 1, "builders"), created(2, 1));
  assert.deepEqual(team.store.createCategory(1, 2, "  the writers "), created(3, 2));
  assert.deepEqual(names(team), ["builders", "the writers"]);
  assert.deepEqual(team.store.createCategory(9, 1, "builders"), refused("notFound"));
});

test("two names are the same without looking at capitals or at the spaces at the ends, only inside a project", async (context) => {
  const { store } = await withCategories(context, "Élite Team", "writers");
  assert.deepEqual([" élite team ", "E\u0301LITE TEAM"].map((name) => store.createCategory(1, 3, name)), [refused("nameTaken"), refused("nameTaken")]);
  assert.deepEqual(store.renameCategory(2, 3, "ÉLITE team"), refused("nameTaken"));
  assert.deepEqual(store.renameCategory(1, 3, "élite team"), saved(4));
  assert.deepEqual(store.createCategory(2, 1, "writers"), created(2, 3));
});

test("an empty name, a long one or one with an invisible character is refused, also in a rename", async (context) => {
  const team = await withCategories(context, "builders");
  const wrong = ["", "   ", "x".repeat(41), "two\nlines", "a\u200bb"];
  assert.deepEqual(wrong.map((name) => team.store.createCategory(1, 2, name)), wrong.map(() => refused("invalidName")));
  assert.deepEqual(wrong.map((name) => team.store.renameCategory(1, 2, name)), wrong.map(() => refused("invalidName")));
  assert.deepEqual(team.store.renameCategory(1, 2, "🦊".repeat(40)), saved(3));
});

test("a bot has one category of its project, or none", async (context) => {
  const team = await withCategories(context, "builders", "writers");
  const { store } = team;
  assert.deepEqual([store.chooseCategory(1, 3, 1), store.chooseCategory(2, 4, 1), store.chooseCategory(1, 5, 2)], [saved(4), saved(5), saved(6)]);
  assert.deepEqual(first(team).categories.map(({ bots }) => bots), [[2], [1]]);
  assert.deepEqual(store.chooseCategory(2, 6, null), saved(7));
  assert.deepEqual(first(team).categories.map(({ bots }) => bots), [[], [1]]);
  assert.deepEqual([store.chooseCategory(4, 1, 1), store.chooseCategory(1, 7, 9), store.chooseCategory(9, 7, 1)], [refused("notFound"), refused("notFound"), refused("botNotFound")]);
});

test("a removed bot leaves its category and can't receive another", async (context) => {
  const team = await withCategories(context, "builders");
  team.store.chooseCategory(1, 2, 1);
  assert.equal(team.store.removeBot(1, 9), "removed");
  assert.deepEqual(first(team).categories, [{ id: 1, name: "builders", bots: [] }]);
  assert.deepEqual(team.store.chooseCategory(1, 3, 1), refused("botNotFound"));
  assert.deepEqual(team.store.removeCategory(1, 3), saved(4));
});

test("removing a category keeps its bots, without one", async (context) => {
  const team = await withCategories(context, "builders", "writers");
  team.store.chooseCategory(1, 3, 1);
  team.store.chooseCategory(2, 4, 2);
  assert.deepEqual(team.store.removeCategory(1, 5), saved(6));
  assert.deepEqual(first(team).categories, [{ id: 2, name: "writers", bots: [2] }]);
  assert.deepEqual(team.store.bots(1).map(({ id }) => id), [1, 2, 3]);
  assert.deepEqual(team.store.removeCategory(1, 6), refused("notFound"));
});

test("the order needs each category of the project once", async (context) => {
  const team = await withCategories(context, "one", "two", "three");
  team.store.createCategory(2, 1, "other");
  assert.deepEqual([[3, 1], [3, 1, 1], [3, 1, 4], [3, 1, 2, 4]].map((order) => team.store.orderCategories(1, 4, order)), Array(4).fill(refused("wrongOrder")));
  assert.deepEqual(team.store.orderCategories(1, 4, [3, 1, 2]), saved(5));
  assert.deepEqual(names(team), ["three", "one", "two"]);
  assert.deepEqual(team.store.orderCategories(9, 1, []), refused("notFound"));
});

test("each change over an older version is refused and changes nothing", async (context) => {
  const team = await withCategories(context, "builders", "writers");
  team.store.chooseCategory(1, 3, 1);
  const before = team.store.categories();
  const { store } = team;
  const old = [store.createCategory(1, 3, "new"), store.renameCategory(1, 3, "new"), store.orderCategories(1, 3, [2, 1]), store.removeCategory(1, 3), store.chooseCategory(1, 3, 2), store.chooseCategory(1, 3, null)];
  assert.deepEqual(old, old.map(() => refused("changed")));
  assert.deepEqual(store.categories(), before);
});

test("the categories, their order and their bots stay after a restart, and a database from before opens without any", async (context) => {
  const root = temporaryFolder(context);
  mkdirSync(join(root, "ant"));
  const open = async (migrations = readMigrations()) => {
    const team = await openTeam({ folder: join(root, "team"), rules: deliveryRules, now: () => 1, migrations });
    context.after(() => team.close().catch(() => undefined));
    return team;
  };
  const old = await open(readMigrations().slice(0, 41));
  old.store.createProject({ name: "one", cardPrefix: "ONE" });
  assert.equal(old.store.createBot({ project: 1, name: "ant", agent: "claude", folder: join(root, "ant"), description: "", reusesFolder: false }, 1).kind, "created");
  await old.close();
  const team = await open();
  assert.deepEqual([team.store.categories(), team.store.bots(1).map(({ id, name, descriptionVersion }) => [id, name, descriptionVersion])], [[{ project: 1, version: 1, categories: [] }], [[1, "ant", 1]]]);
  team.store.createCategory(1, 1, "builders");
  team.store.createCategory(1, 2, "writers");
  team.store.orderCategories(1, 3, [2, 1]);
  team.store.chooseCategory(1, 4, 1);
  await team.close();
  assert.deepEqual((await open()).store.categories(), [{ project: 1, version: 5, categories: [{ id: 2, name: "writers", bots: [] }, { id: 1, name: "builders", bots: [1] }] }]);
});

test("a bot without the permission can't change a category, not even one that manages the board, and only guild team names it", async (context) => {
  const team = await withCategories(context, "lighthouse");
  writeIn(team.path, sessions);
  team.store.chooseCategory(1, 2, 1);
  team.store.chooseCategory(2, 3, 1);
  assert.equal(team.board.setManager(1, true, 1), "changed");
  const before = team.store.categories();
  const ask = async (path: string, body: object) => {
    const sent = request({ socketPath: socketPathOf(team.folder), path, method: "POST" });
    sent.end(JSON.stringify(body));
    const [response] = await once(sent, "response");
    response.resume();
    return response.statusCode;
  };
  const routes = ["projects/1/categories", "projects/1/categories/order", "categories/1/rename", "categories/1/remove", "bots/1/category"];
  for (const route of routes) assert.equal(await ask(`/api/team/${route}`, { version: 4, name: "new", order: [1], category: null }), 404, route);
  for (const kind of ["categories", "createCategory", "chooseCategory", "removeCategory"]) assert.equal(await ask("/command", { action: { kind, version: 4, name: "new", category: null } }), 400, kind);
  assert.notEqual((await runAs(team, "t1", ["category", "new"])).code, 0);
  assert.equal((await runAs(team, "t1", ["team", "category", "create", "new", "--version", "4"])).code, 1);
  assert.deepEqual(team.store.categories(), before);

  await runAs(team, "t1", ["board", "create", "--title", "Paint", "--bot", "bay"]);
  await runAs(team, "t1", ["note", "add", "Use tabs"]);
  await runAs(team, "t1", ["message", "bay", "hello"]);
  team.rooms.createRoom({ project: 1, name: "plans", members: [1, 2] }, 1);
  const commands = [["bots"], ["board"], ["board", "list"], ["board", "show", "ONE-1"], ["note", "list"], ["message", "list"], ["room", "list"], ["card"]];
  for (const words of commands) {
    const { output, errors } = await runAs(team, "t1", words);
    assert.notEqual(output + errors, "", words.join(" "));
    assert.doesNotMatch(output + errors, /lighthouse|categor/i, words.join(" "));
  }
});

test("no card, message or room text for a bot has the name of its category", async (context) => {
  const world = await started(context);
  const { store, rooms, board } = world.team();
  store.createCategory(1, 1, "lighthouse");
  store.chooseCategory(1, 2, 1);
  assert.equal(store.chooseCategory(2, 3, 1).kind, "saved");
  const texts = () => world.terminals.sent.filter(({ to }) => to === world.terminalOf(2)).map(({ text }) => text);
  const receives = async (count: number) => {
    world.loop().lookAtNew();
    await world.askRooms();
    await world.look(2);
    assert.equal(texts().length, count);
    world.receives(2);
    await world.look(2);
    world.tell(2, reply("ok"), complete);
    world.status(2, "idle");
    await world.look(2);
    await world.advance(30_000);
  };
  world.fromUser("a direct message", 2);
  await receives(1);
  rooms.createRoom({ project: 1, name: "plans", members: [1, 2] }, world.clock.now);
  await world.askRooms();
  world.clock.now += graceAfterStart;
  writeInRoom(rooms, 1, "@biscuit a room message", world.clock.now);
  await receives(2);
  assert.equal(createBoard(board, () => world.clock.now).create({ kind: "user" }, { project: 1, title: "a card of its own", details: "", doneWhen: "", priority: null, cardKind: null, bot: 2, ideaOf: null }).kind, "created");
  world.startCard(2);
  await receives(3);
  ["a direct message", "a room message", "a card of its own"].forEach((text, index) => assert.ok(texts()[index]?.includes(text), text));
  assert.doesNotMatch(texts().join("\n"), /lighthouse|categor/i);
});
