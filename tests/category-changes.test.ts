import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import type { CategoryChange } from "../server/core/ports/team-changes.ts";
import { createTeamChangeCommand } from "../server/core/team/team-command.ts";
import { biscuit, cedar, maple, place } from "./bot-start-world.ts";
import { knownLooks } from "../server/http/team.ts";
import { runAs, sessions, teamIn } from "./command-team.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

const move = (bot: string, category: string | null): CategoryChange => ({ kind: "move", bot, category });
const create = (name: string): CategoryChange => ({ kind: "create", name });
const rename = (category: string, name: string): CategoryChange => ({ kind: "rename", category, name });
const order = (...categories: readonly string[]): CategoryChange => ({ kind: "order", categories });

// The user made two categories, so their version is 3.
async function organizing(context: TestContext) {
  const world = await place(context, { starters: [] });
  writeIn(world.path, "update bot set is_on = 1");
  world.team().board.setOrganizer(maple, true, 1);
  const { store } = world.team();
  store.createCategory(1, 1, "builders");
  store.createCategory(1, 2, "writers");
  const project = () => store.categories()[0] ?? assert.fail("no project");
  const version = () => project().version;
  const ask = (change: CategoryChange, { session = maple, version: given = version() } = {}) => store.changeCategoriesAsBot({ session, version: given, change }, 5);
  const now = () => project().categories.map(({ name, bots }) => [name, ...bots]);
  const shown = () => store.categoryChanges().map(({ id: _id, project: _project, author, atMilliseconds: _at, ...change }) => ({ by: author.name, ...change }));
  const undo = (id: number, given = version()) => store.undoChange(id, given, 9);
  const rows = () => rowsIn(world.path, "select id from team_change").length;
  return { ...world, store, ask, now, shown, undo, version, rows };
}

test("a bot creates, renames and orders categories and moves bots, and each change says who and what was before", async (context) => {
  const { store, ask, now, shown } = await organizing(context);
  assert.deepEqual(ask(create(" readers ")), { kind: "saved", version: 4 });
  assert.deepEqual(shown(), [{ by: "maple", kind: "created", name: "readers" }]);
  assert.equal(ask(rename("READERS", "testers")).kind, "saved");
  assert.deepEqual(shown(), [{ by: "maple", kind: "renamed", name: "testers", before: "readers" }]);
  assert.equal(ask(order("testers", "Builders", "writers")).kind, "saved");
  assert.deepEqual(shown(), [{ by: "maple", kind: "ordered", before: ["builders", "writers", "testers"] }]);
  assert.equal(ask(move("biscuit", "writers")).kind, "saved");
  assert.equal(ask(move("maple", "testers")).kind, "saved");
  assert.equal(ask(move("biscuit", null)).kind, "saved");
  assert.deepEqual(now(), [["testers", maple], ["builders"], ["writers"]]);
  assert.deepEqual(shown().slice(1), [{ by: "maple", kind: "moved", bot: maple, before: null }, { by: "maple", kind: "moved", bot: biscuit, before: "writers" }]);
  assert.deepEqual(store.categoryChanges().map(({ project, atMilliseconds }) => [project, atMilliseconds]), [[1, 5], [1, 5], [1, 5]]);
});

test("each refusal of a change of categories changes nothing", async (context) => {
  type World = Awaited<ReturnType<typeof organizing>>;
  const cases: readonly [string, (world: World) => unknown][] = [
    ["mayNotOrganize", ({ ask }) => ask(create("a"), { session: cedar })],
    ["mayNotOrganize", ({ ask, team }) => (team().board.setOrganizer(maple, false, 2), ask(create("a")))],
    ["callerNotFound", ({ ask, path }) => (writeIn(path, "update session set ended_ms = 1 where id = 1"), ask(create("a")))],
    ["changed", ({ ask }) => ask(create("a"), { version: 2 })],
    ["changed", ({ ask }) => ask(move("walnut", "nothing"), { version: 2 })],
    ["invalidName", ({ ask }) => ask(create(" "))],
    ["invalidName", ({ ask }) => ask(rename("writers", "x".repeat(41)))],
    ["nameTaken", ({ ask }) => ask(create("WRITERS"))],
    ["nameTaken", ({ ask }) => ask(rename("writers", "Builders"))],
    ["notFound", ({ ask }) => ask(rename("cooks", "a"))],
    ["notFound", ({ ask }) => ask(move("biscuit", "cooks"))],
    ["botNotFound", ({ ask }) => ask(move("walnut", "writers"))],
    ["botNotFound", ({ ask, store }) => (store.removeBot(biscuit, 2), ask(move("biscuit", "writers")))],
    ["botNotFound", ({ ask, store, path }) => (store.createProject({ name: "two", cardPrefix: "TWO" }), writeIn(path, "update bot set project = 2 where id = 2"), ask(move("biscuit", "writers")))],
    ["beingRemoved", ({ ask, path }) => (writeIn(path, "update bot set removing_ms = 1 where id = 2"), ask(move("biscuit", "writers")))],
    ["wrongOrder", ({ ask }) => ask(order("writers"))],
    ["wrongOrder", ({ ask }) => ask(order("writers", "writers"))],
    ["wrongOrder", ({ ask }) => ask(order("writers", "cooks"))],
    ["same", ({ ask }) => ask(order("builders", "writers"))],
    ["same", ({ ask }) => ask(rename("writers", "writers"))],
    ["same", ({ ask }) => ask(move("biscuit", null))],
  ];
  for (const [kind, attempt] of cases) {
    const world = await organizing(context);
    assert.deepEqual(attempt(world), { kind }, kind);
    assert.deepEqual([world.rows(), world.version(), world.now()], [0, 3, [["builders"], ["writers"]]], kind);
  }
});

test("a category of another project can't be named", async (context) => {
  const { store, ask } = await organizing(context);
  store.createProject({ name: "two", cardPrefix: "TWO" });
  store.createCategory(2, 1, "cooks");
  assert.deepEqual([ask(move("biscuit", "cooks")).kind, ask(rename("cooks", "a")).kind], ["notFound", "notFound"]);
});

test("of two changes over the same version, one is saved", async (context) => {
  const { ask, team, rows } = await organizing(context);
  team().board.setOrganizer(cedar, true, 1);
  assert.deepEqual([ask(create("a"), { version: 3 }).kind, ask(move("biscuit", "writers"), { version: 3, session: cedar }).kind, rows()], ["saved", "changed", 1]);
});

test("the undo of the categories goes back one change at a time, and once for two clicks", async (context) => {
  const { ask, now, undo, shown, version } = await organizing(context);
  ask(create("readers"));
  ask(rename("readers", "testers"));
  ask(order("testers", "writers", "builders"));
  assert.deepEqual([undo(1), undo(2), undo(3, version() - 1)], ["changed", "changed", "changed"]);
  assert.deepEqual([undo(3), undo(3), now()], ["undone", "changed", [["builders"], ["writers"], ["testers"]]]);
  assert.deepEqual([undo(2), now(), undo(1), now(), shown()], ["undone", [["builders"], ["writers"], ["readers"]], "undone", [["builders"], ["writers"]], []]);
});

test("the undo of a move is apart from the one of another bot and of the categories", async (context) => {
  const { ask, now, undo } = await organizing(context);
  ask(move("biscuit", "writers"));
  ask(move("biscuit", "builders"));
  ask(move("cedar", "writers"));
  ask(create("readers"));
  assert.deepEqual([undo(1), undo(2), now()], ["changed", "undone", [["builders"], ["writers", biscuit, cedar], ["readers"]]]);
  assert.deepEqual([undo(1), now()], ["undone", [["builders"], ["writers", cedar], ["readers"]]]);
});

test("a new category with bots keeps its creation, and an undone one leaves no move to go back to it", async (context) => {
  const { ask, undo, shown } = await organizing(context);
  ask(create("readers"));
  ask(move("biscuit", "readers"));
  assert.equal(undo(1), "categoryInUse");
  assert.equal(shown().length, 2);
  ask(move("biscuit", "writers"));
  assert.deepEqual([undo(1), shown(), undo(3), undo(2)], ["undone", [], "changed", "changed"]);
});

test("a category that leaves closes the older moves of its bots, and not the newer ones", async (context) => {
  const cases: readonly [string, number, readonly unknown[], number][] = [
    ["the last one", 2, [], 2],
    ["the one in the middle", 1, [["moved", "writers"]], 3],
  ];
  for (const [name, removed, left, moves] of cases) {
    const { store, ask, shown, undo, version, rows } = await organizing(context);
    ask(create("readers"));
    for (const category of ["builders", "writers", "readers"].slice(0, moves)) ask(move("biscuit", category));
    assert.equal(rows(), moves + 1);
    assert.equal(store.removeCategory(removed, version()).kind, "saved");
    assert.deepEqual(shown().map((change) => [change.kind, change.kind === "moved" && change.before]), left, name);
    assert.deepEqual([undo(2), undo(3)], ["changed", "changed"], name);
  }
});

test("a change of the user closes the ones of bots that it replaces, and no other", async (context) => {
  const cases: readonly [string, (store: Awaited<ReturnType<typeof organizing>>["store"], version: number) => { readonly kind: string }, readonly string[]][] = [
    ["create", (store, version) => store.createCategory(1, version, "new"), ["moved", "moved"]],
    ["rename", (store, version) => store.renameCategory(1, version, "new"), ["moved", "moved"]],
    ["order", (store, version) => store.orderCategories(1, version, [3, 2, 1]), ["moved", "moved"]],
    ["remove", (store, version) => store.removeCategory(2, version), ["moved"]],
    ["choose", (store, version) => store.chooseCategory(biscuit, version, 1), ["created", "moved"]],
    ["an old version", (store) => store.chooseCategory(biscuit, 1, 1), ["created", "moved", "moved"]],
  ];
  for (const [name, change, left] of cases) {
    const { store, ask, shown, version } = await organizing(context);
    ask(create("readers"));
    ask(move("biscuit", "writers"));
    ask(move("cedar", "builders"));
    change(store, version());
    assert.deepEqual(shown().map(({ kind }) => kind), left, name);
  }
});

test("the move of a removed bot isn't shown and can't be undone", async (context) => {
  const { store, ask, shown, undo } = await organizing(context);
  ask(move("biscuit", "writers"));
  store.removeBot(biscuit, 6);
  assert.deepEqual([shown(), undo(1)], [[], "notFound"]);
});

test("the command says each refusal, and the words of each change", async () => {
  let answer: object = { kind: "saved", version: 4 };
  const ask = createTeamChangeCommand({ looks: knownLooks, team: "/t/bin/guild", store: { rolesFor: () => null }, live: { chooseLeadAsBot: () => assert.fail(), chooseLookAsBot: () => assert.fail(), describeAsBot: () => assert.fail(), changeCategoriesAsBot: () => answer as never } });
  const change = () => ask(7, { kind: "changeCategories", version: 3, change: create("a") });
  assert.deepEqual(change(), { kind: "categoriesChanged", version: 4 });
  for (const [kind, text] of [["mayNotOrganize", /Only the user gives it, on the page/], ["botNotFound", /no bot/], ["beingRemoved", /being removed/], ["notFound", /no category/], ["changed", /guild team show/], ["same", /already/], ["invalidName", /40/], ["nameTaken", /Another category/], ["wrongOrder", /every category/]] as const) {
    answer = { kind };
    const refusal = change();
    assert.ok(refusal?.kind === "refused" && text.test(refusal.reason) && refusal.reason.endsWith("Nothing was changed."), kind);
  }
  answer = { kind: "callerNotFound" };
  assert.equal(change(), null);
});

test("the description of a bot and the name of a category come from a file, and are never saved as -", async (context) => {
  const team = await teamIn(context, undefined, undefined, undefined, undefined, true);
  writeIn(team.path, `${sessions}; update bot set is_on = 1`);
  team.board.setOrganizer(1, true, 1);
  await runAs(team, "t1", ["team", "describe", "bay", "--version", "1", "-"], "reads the code\n");
  await runAs(team, "t1", ["team", "category", "create", "-", "--version", "1"], "builders\n");
  assert.deepEqual([rowsIn(team.path, "select description from bot where name = 'bay'"), rowsIn(team.path, "select name from category")], [[["reads the code"]], [["builders"]]]);
});

test("guild team shows the categories to every bot, and takes only whole changes", async (context) => {
  const team = await teamIn(context, undefined, undefined, undefined, undefined, true);
  writeIn(team.path, `${sessions}; update bot set is_on = 1`);
  team.board.setOrganizer(1, true, 1);
  const run = (...words: readonly string[]) => runAs(team, "t1", ["team", ...words]);
  const saved = async (...words: readonly string[]) => assert.equal((await run(...words)).code, 0, words.join(" "));
  await saved("category", "create", "builders", "--version", "1");
  await saved("category", "create", "writers", "--version", "2");
  await saved("category", "rename", "writers", "the readers", "--version", "3");
  await saved("category", "order", "the readers", "builders", "--version", "4");
  await saved("move", "bay", "builders", "--version", "5");
  assert.equal((await runAs(team, "t2", ["team", "show"])).output, 'Categories, version 6: "the readers", "builders"\nClasses: mage, warrior, hunter, master, smith, bard, druid, rogue, healer, apprentice\nColors: red, orange, yellow, lime, green, teal, blue, violet, pink, brown, chalk, stone\nant  version 1  without a category  look version 1, class not chosen, color not chosen  lead version 1, answers to the user  is ant\nbay (you)  version 1  in "builders"  look version 1, class not chosen, color not chosen  lead version 1, answers to the user  is bay\ncod  version 1  without a category  look version 1, class not chosen, color not chosen  lead version 1, answers to the user  is cod\n');
  await saved("move", "bay", "--none", "--version", "6");
  const wrong = [["move", "bay"], ["move", "bay", "builders"], ["move", "bay", "a", "b", "--version", "7"], ["category", "create", "--version", "7"], ["category", "create", "a", "b", "--version", "7"], ["category", "rename", "a", "--version", "7"], ["category", "remove", "builders", "--version", "7"], ["category", "create", "a", "--version", "0"]];
  for (const words of wrong) assert.equal((await run(...words)).code, 2, words.join(" "));
  assert.match((await runAs(team, "t2", ["team", "move", "ant", "builders", "--version", "7"])).errors, /Only the user gives it/);
});
