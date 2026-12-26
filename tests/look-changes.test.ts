import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import type { ChosenLook } from "../server/core/ports/store.ts";
import { createTeamChangeCommand } from "../server/core/team/team-command.ts";
import { knownLooks } from "../server/http/team.ts";
import { biscuit, cedar, maple, place } from "./bot-start-world.ts";
import { runAs, sessions, teamIn } from "./command-team.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

const fail = () => assert.fail();

type World = Awaited<ReturnType<typeof organizing>>;

async function organizing(context: TestContext) {
  const world = await place(context, { starters: [] });
  writeIn(world.path, "update bot set is_on = 1");
  world.team().board.setOrganizer(maple, true, 1);
  const { store } = world.team();
  const look = (chosen: ChosenLook, { session = maple, name = "biscuit", version = 1 } = {}) => store.chooseLookAsBot({ session, name, version, look: chosen }, 5);
  const now = (bot = biscuit) => {
    const { version, class: savedClass, color } = store.bots(1).find(({ id }) => id === bot)?.look ?? assert.fail("no bot");
    return [version, savedClass, color];
  };
  const rows = () => rowsIn(world.path, "select id, closed_by from team_change order by id");
  return { ...world, store, look, now, rows };
}

test("a bot with the permission changes the look of another and its own, and the change says who, when and both values of before", async (context) => {
  const { store, look, now } = await organizing(context);
  store.chooseLook(biscuit, 1, { class: "druid", color: "teal" });
  assert.deepEqual(look({ class: "mage" }, { version: 2 }), { kind: "chosen", version: 3 });
  assert.deepEqual(look({ class: "bard", color: "red" }, { name: "maple" }), { kind: "chosen", version: 2 });
  assert.deepEqual([now(), now(maple)], [[3, "mage", "teal"], [2, "bard", "red"]]);
  assert.deepEqual(store.lookChanges(), [
    { id: 1, bot: biscuit, author: { bot: maple, name: "maple" }, before: { class: "druid", color: "teal" }, atMilliseconds: 5 },
    { id: 2, bot: maple, author: { bot: maple, name: "maple" }, before: { class: null, color: null }, atMilliseconds: 5 },
  ]);
  assert.deepEqual([store.categoryChanges(), store.descriptionChanges()], [[], []]);
});

test("each refusal of a look changes nothing", async (context) => {
  const cases: readonly [string, (world: World) => unknown][] = [
    ["mayNotOrganize", ({ look }) => look({ class: "mage" }, { session: cedar })],
    ["mayNotOrganize", ({ look, team }) => (team().board.setOrganizer(maple, false, 2), look({ class: "mage" }))],
    ["callerNotFound", ({ look, path }) => (writeIn(path, "update session set ended_ms = 1 where id = 1"), look({ class: "mage" }))],
    ["notFound", ({ look }) => look({ class: "mage" }, { name: "walnut" })],
    ["notFound", ({ look, store }) => (store.removeBot(cedar, 2), look({ class: "mage" }, { name: "cedar" }))],
    ["notFound", ({ look, store, path }) => (store.createProject({ name: "two", cardPrefix: "TWO" }), writeIn(path, "update bot set project = 2 where id = 3"), look({ class: "mage" }, { name: "cedar" }))],
    ["beingRemoved", ({ look, path }) => (writeIn(path, "update bot set removing_ms = 1 where id = 2"), look({ class: "mage" }))],
    ["changed", ({ look }) => look({ class: "mage" }, { version: 2 })],
    ["same", ({ look, path }) => (writeIn(path, "update bot set class = 'mage'"), look({ class: "mage" }))],
  ];
  for (const [kind, attempt] of cases) {
    const world = await organizing(context);
    assert.deepEqual(attempt(world), { kind }, kind);
    assert.deepEqual([world.rows(), world.now()[0]], [[], 1], kind);
  }
});

test("of two looks over the same version, one is saved", async (context) => {
  const { look, team, rows, now } = await organizing(context);
  team().board.setOrganizer(cedar, true, 1);
  assert.deepEqual([look({ class: "mage" }).kind, look({ color: "red" }, { session: cedar }).kind, rows().length, now()], ["chosen", "changed", 1, [2, "mage", null]]);
});

test("the undo brings the class and the color back after a restart, one change at a time and once for two clicks", async (context) => {
  const { look, team, open, store } = await organizing(context);
  store.describeAsBot({ session: maple, name: "biscuit", version: 1, description: "reads" }, 5);
  look({ class: "mage", color: "red" });
  look({ class: "bard", color: "blue" }, { version: 2 });
  await team().close();
  const { store: later } = await open();
  const undo = (id: number, version: number) => later.undoChange(id, version, 9);
  const lookNow = () => later.bots(1).find(({ id }) => id === biscuit)?.look;
  assert.deepEqual([undo(2, 3), undo(3, 2), undo(3, 3), undo(3, 4)], ["changed", "changed", "undone", "changed"]);
  assert.deepEqual(lookNow(), { version: 4, class: "mage", color: "red" });
  assert.deepEqual([undo(2, 4), lookNow(), later.lookChanges()], ["undone", { version: 5, class: null, color: null }, []]);
  assert.equal(later.descriptionChanges().length, 1);
});

test("a choice of the user closes the looks of that bot, and one over an old version closes nothing", async (context) => {
  const { store, look, rows } = await organizing(context);
  look({ class: "mage" });
  look({ class: "mage" }, { name: "cedar" });
  store.describeAsBot({ session: maple, name: "biscuit", version: 1, description: "reads" }, 5);
  assert.equal(store.chooseLook(biscuit, 1, { color: "red" }).kind, "lookChanged");
  assert.equal(store.lookChanges().length, 2);
  assert.equal(store.chooseLook(biscuit, 2, { color: "red" }).kind, "chosen");
  assert.deepEqual([rows(), store.undoChange(1, 3, 9)], [[[1, "user"], [2, null], [3, null]], "changed"]);
});

test("the look of a removed bot can't be undone, and the one of a removed author can", async (context) => {
  const { store, look, team } = await organizing(context);
  team().board.setOrganizer(cedar, true, 1);
  look({ class: "mage" }, { session: cedar });
  look({ class: "mage" }, { name: "maple", session: cedar });
  store.removeBot(cedar, 6);
  store.removeBot(maple, 6);
  assert.deepEqual([store.undoChange(1, 2, 9), store.undoChange(2, 2, 9)], ["undone", "notFound"]);
});

test("the update keeps each saved change with its number and its state, and the next one gets a new number", async (context) => {
  const { path, team, open } = await place(context, { migrations: readMigrations().slice(0, 54), starters: [] });
  await team().close();
  const saved = "select id, project, author, kind, bot, category, before, after, created_ms, closed_ms, closed_by from team_change order by id";
  writeIn(path, `insert into team_change (id, project, author, kind, bot, category, before, after, created_ms, closed_ms, closed_by) values
    (3, 1, 1, 'description', 2, null, 'a', 'b', 5, null, null), (4, 1, 1, 'category created', null, 7, '', 'c', 6, 8, 'undo'), (9, 1, 1, 'categories ordered', null, null, '[1,2]', '[2,1]', 7, 9, 'user')`);
  const before = rowsIn(path, saved);
  const { store, board } = await open(readMigrations());
  assert.deepEqual([rowsIn(path, saved), before.length], [before, 3]);
  writeIn(path, "update bot set is_on = 1");
  board.setOrganizer(maple, true, 1);
  assert.equal(store.chooseLookAsBot({ session: maple, name: "biscuit", version: 1, look: { color: "red" } }, 5).kind, "chosen");
  assert.equal(store.lookChanges()[0]?.id, 10);
});

test("the command refuses a name outside the lists with the list, and says each other refusal", () => {
  let answer: object = { kind: "chosen", version: 2 };
  const asked: unknown[] = [];
  const ask = createTeamChangeCommand({ looks: knownLooks, team: "/t/bin/guild", store: { rolesFor: () => null }, live: { chooseLeadAsBot: fail, describeAsBot: fail, changeCategoriesAsBot: fail, chooseLookAsBot: (request) => (asked.push(request), answer as never) } });
  const look = (chosen: ChosenLook) => ask(7, { kind: "chooseLook", bot: "biscuit", version: 1, ...chosen });
  const refusalOf = (chosen: ChosenLook) => {
    const refusal = look(chosen);
    return refusal?.kind === "refused" ? refusal.reason : "";
  };
  assert.match(refusalOf({ class: "Mage" }), /no class Mage\. The classes are: mage, warrior.*Nothing was changed\.$/);
  assert.match(refusalOf({ class: "mage", color: "gold" }), /no color gold\. The colors are: red, orange.*Nothing was changed\.$/);
  assert.deepEqual(asked, []);
  assert.deepEqual([look({ color: "red" }), asked], [{ kind: "lookChosen", bot: "biscuit", version: 2 }, [{ session: 7, name: "biscuit", version: 1, look: { color: "red" } }]]);
  for (const [kind, text] of [["mayNotOrganize", /Only the user gives it, on the page/], ["notFound", /no bot biscuit/], ["beingRemoved", /being removed/], ["changed", /guild team show/], ["same", /already has/]] as const) {
    answer = { kind };
    assert.match(refusalOf({ class: "mage" }), text, kind);
  }
  answer = { kind: "callerNotFound" };
  assert.equal(look({ class: "mage" }), null);
});

test("guild team look takes the class, the color or both, in any order, and show gives the look of each bot", async (context) => {
  const team = await teamIn(context, undefined, undefined, undefined, undefined, true);
  writeIn(team.path, `${sessions}; update bot set is_on = 1`);
  team.board.setOrganizer(1, true, 1);
  const run = (...words: readonly string[]) => runAs(team, "t1", ["team", "look", ...words]);
  assert.deepEqual(await run("bay", "--color", "red", "--version", "1"), { code: 0, errors: "", output: "The look of bay is saved. Its version is 2. The user sees the change, and can undo it.\n" });
  assert.equal((await run("bay", "--version", "2", "--class", "mage", "--color", "blue")).code, 0);
  assert.match((await runAs(team, "t2", ["team", "show"])).output, /^bay \(you\) .* look version 3, class mage, color blue  lead version 1, answers to the user  is bay$/m);
  assert.equal((await run("bay", "--version", "3", "--color", "pink")).code, 0);
  assert.deepEqual(team.store.bots(1).find(({ name }) => name === "bay")?.look, { version: 4, class: "mage", color: "pink" });
  assert.match((await run("bay", "--version", "3", "--class", "king")).errors, /The classes are: mage/);
  assert.match((await runAs(team, "t2", ["team", "look", "ant", "--version", "1", "--class", "mage"])).errors, /Only the user gives it/);
  const wrong = [[], ["bay"], ["bay", "--version", "3"], ["bay", "--class", "mage"], ["bay", "--version", "0", "--class", "mage"], ["bay", "--version", "3", "--class"], ["bay", "--version", "3", "--class", "mage", "--class", "bard"], ["bay", "--version", "3", "--name", "x", "--class", "mage"]];
  for (const words of wrong) assert.equal((await run(...words)).code, 2, words.join(" "));
});
