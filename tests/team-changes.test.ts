import assert from "node:assert/strict";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { createTeamChangeCommand, descriptionOfBot } from "../server/core/team/team-command.ts";
import { botOrganizerRoutes } from "../server/http/bot-starts.ts";
import type { Answer } from "../server/http/routes.ts";
import { knownLooks, teamRoutes } from "../server/http/team.ts";
import { biscuit, cedar, maple, place } from "./bot-start-world.ts";
import { runAs, sessions, teamIn } from "./command-team.ts";
import { rowsIn, writeIn } from "./team-folders.ts";

async function organizing(context: TestContext) {
  const world = await place(context, { starters: [] });
  writeIn(world.path, "update bot set is_on = 1");
  assert.equal(world.team().board.setOrganizer(maple, true, 1), "changed");
  const { store } = world.team();
  const describe = (description: string, { session = maple, name = "biscuit", version = 1 } = {}) => store.describeAsBot({ session, name, version, description }, 5);
  const now = (bot = biscuit) => {
    const { description, descriptionVersion } = store.bots(1).find(({ id }) => id === bot) ?? assert.fail("no bot");
    return [description, descriptionVersion];
  };
  const rows = () => rowsIn(world.path, "select author, bot, before, after, closed_by from team_change order by id");
  return { ...world, store, describe, now, rows };
}

const routeOf = (store: object, pattern: string) => {
  const team = { describe: (bot: number, text: string, version: number | null) => (store as { describeBot: (...given: unknown[]) => unknown }).describeBot(bot, text, version, 9), undoChange: (change: number, version: number) => (store as { undoChange: (...given: unknown[]) => unknown }).undoChange(change, version, 9) };
  const route = teamRoutes(team as never, {} as never).find((other) => other.pattern === pattern) ?? assert.fail(pattern);
  return (id: number | string, body: unknown): string => {
    const { status, body: answer } = route.answer({ parameters: { id: String(id) }, body } as never) as Answer;
    return `${status}${answer ? ` ${(answer as { error: { code: string } }).error.code}` : ""}`;
  };
};

test("a bot with the permission describes another and itself, and the change says who, when and the text of before", async (context) => {
  const { store, describe, now, rows } = await organizing(context);
  store.describeBot(biscuit, "of the user", null, 2);
  assert.deepEqual(describe("reads the code", { version: 2 }), { kind: "described", version: 3 });
  assert.deepEqual(describe("leads", { name: "maple" }), { kind: "described", version: 2 });
  assert.deepEqual([now(), now(maple)], [["reads the code", 3], ["leads", 2]]);
  assert.deepEqual(store.descriptionChanges(), [
    { id: 1, bot: biscuit, author: { bot: maple, name: "maple" }, before: "of the user", atMilliseconds: 5 },
    { id: 2, bot: maple, author: { bot: maple, name: "maple" }, before: "", atMilliseconds: 5 },
  ]);
  assert.deepEqual(rows(), [[maple, biscuit, "of the user", "reads the code", null], [maple, maple, "", "leads", null]]);
});

test("each refusal of a description changes nothing", async (context) => {
  type World = Awaited<ReturnType<typeof organizing>>;
  const cases: readonly [string, (world: World) => unknown][] = [
    ["mayNotOrganize", ({ describe }) => describe("a", { session: cedar })],
    ["mayNotOrganize", ({ describe, team }) => (team().board.setOrganizer(maple, false, 2), describe("a"))],
    ["mayNotOrganize", ({ describe, team }) => (team().board.setManager(cedar, true, 2), team().board.setOperator(cedar, true, 2), describe("a", { session: cedar }))],
    ["callerNotFound", ({ describe, path }) => (writeIn(path, "update session set ended_ms = 1 where id = 1"), describe("a"))],
    ["callerNotFound", ({ describe, path }) => (writeIn(path, "update bot set is_on = 0 where id = 1"), describe("a"))],
    ["callerNotFound", ({ describe, path }) => (writeIn(path, "update bot set removing_ms = 1 where id = 1"), describe("a"))],
    ["notFound", ({ describe }) => describe("a", { name: "walnut" })],
    ["notFound", ({ describe, store, path }) => (store.createProject({ name: "two", cardPrefix: "TWO" }), writeIn(path, "update bot set project = 2 where id = 2"), describe("a"))],
    ["notFound", ({ describe, store }) => (store.removeBot(biscuit, 2), describe("a"))],
    ["beingRemoved", ({ describe, path }) => (writeIn(path, "update bot set removing_ms = 1 where id = 2"), describe("a"))],
    ["changed", ({ describe }) => describe("a", { version: 2 })],
    ["sameDescription", ({ describe }) => describe("")],
    ["descriptionTooLong", ({ describe }) => describe("x".repeat(301))],
  ];
  for (const [kind, ask] of cases) {
    const world = await organizing(context);
    assert.deepEqual(ask(world), { kind }, kind);
    assert.deepEqual([world.rows(), rowsIn(world.path, "select description, description_version from bot where id = 2")], [[], [["", 1]]], kind);
  }
});

test("of two changes over the same version, one is saved and the other is refused", async (context) => {
  const { team, describe, now, rows } = await organizing(context);
  team().board.setOrganizer(cedar, true, 1);
  assert.deepEqual([describe("first").kind, describe("second", { session: cedar }).kind, now(), rows().length], ["described", "changed", ["first", 2], 1]);
});

test("the undo goes back one change at a time, once for two clicks, and never over a newer text", async (context) => {
  const { store, describe, now, rows } = await organizing(context);
  store.describeBot(biscuit, "of the user", null, 2);
  describe("one", { version: 2 });
  describe("two", { version: 3 });
  const undo = routeOf(store, "/api/team/changes/:id/undo");
  assert.deepEqual([undo(1, { version: 4 }), undo(2, { version: 3 }), undo(2, {}), undo(9, { version: 4 }), undo("x", { version: 4 })], ["409 change_not_newest", "409 change_not_newest", "400 invalid_body", "404 change_not_found", "404 change_not_found"]);
  assert.deepEqual([undo(2, { version: 4 }), undo(2, { version: 4 }), undo(2, { version: 5 }), now()], ["204", "409 change_not_newest", "409 change_not_newest", ["one", 5]]);
  assert.deepEqual([store.descriptionChanges()[0]?.before, undo(1, { version: 5 }), now(), store.descriptionChanges()], ["of the user", "204", ["of the user", 6], []]);
  assert.deepEqual(rows().map((row) => Object.values(row as object)[4]), ["undo", "undo"]);
});

test("the change of a removed author can be undone, and the one of a removed bot can't", async (context) => {
  const { store, describe, now, path } = await organizing(context);
  describe("one");
  describe("two", { name: "cedar" });
  assert.equal(store.removeBot(maple, 6), "removed");
  assert.deepEqual([store.descriptionChanges()[0]?.author.name, store.undoChange(1, 2, 7), now()], ["maple", "undone", ["", 3]]);
  assert.deepEqual([store.removeBot(cedar, 8), store.undoChange(2, 2, 9)], ["removed", "notFound"]);
  assert.deepEqual(rowsIn(path, "select description from bot where id = 3"), [["two"]]);
});

test("a text of the user over an old version is refused, and one without a version is saved and ends the undo", async (context) => {
  const { store, describe, now, rows } = await organizing(context);
  const save = routeOf(store, "/api/team/bots/:id/describe");
  describe("of the bot");
  assert.deepEqual([save(biscuit, { description: "written in the form", version: 1 }), now(), store.descriptionChanges().length], ["409 description_changed", ["of the bot", 2], 1]);
  assert.deepEqual([save(biscuit, { description: "of the bot", version: 2 }), now(), store.descriptionChanges().length], ["204", ["of the bot", 2], 1]);
  assert.deepEqual([save(biscuit, { description: "a", version: "2" }), save(biscuit, { description: "x".repeat(301) })], ["400 invalid_body", "400 description_too_long"]);
  assert.deepEqual([save(biscuit, { description: "written in the form" }), now(), store.descriptionChanges(), store.undoChange(1, 3, 9), Object.values(rows()[0] as object)[4]], ["204", ["written in the form", 3], [], "changed", "user"]);
  assert.deepEqual([save(biscuit, { description: "", version: 3 }), now()], ["204", ["", 4]]);
});

test("only the page gives the permission, which leaves with the bot, and a restored copy opens without it", async (context) => {
  const { root, team, path, open } = await place(context, { starters: [] });
  const has = (bot: number, from = team()) => from.board.permissions(bot)?.isOrganizer;
  const routes = botOrganizerRoutes({ setOrganizer: (project, bot, isOrganizer) => (project === 1 ? team().board.setOrganizer(bot, isOrganizer, 5) : "notFound") });
  const ask = (bot: string, body: unknown) => (routes[0]?.answer({ parameters: { id: bot }, body } as never) as Answer | undefined)?.status;
  const given = { project: 1, isOrganizer: true };
  assert.deepEqual([ask("2", {}), ask("2", { project: 1, isOperator: true }), ask("x", given), ask("9", given), ask("2", { ...given, project: 2 })], [400, 400, 404, 404, 404]);
  assert.deepEqual([ask("2", given), has(biscuit), has(maple), team().board.permissions(biscuit)?.isOperator], [204, true, false, false]);
  assert.equal((await team().store.copyDaily("2026-12-26")).kind, "made");
  const copy = join(root, "restored");
  mkdirSync(copy, { mode: 0o700 });
  copyFileSync(join(root, "team", "copies", "team-2026-12-26.db"), join(copy, "team.db"));
  assert.deepEqual([has(biscuit, await open(readMigrations(), copy)), has(biscuit)], [false, true]);
  assert.deepEqual([ask("2", { ...given, isOrganizer: false }), has(biscuit), ask("2", given)], [204, false, 204]);
  team().store.removeBot(biscuit, 7);
  assert.deepEqual(rowsIn(path, "select bot, name from permission"), []);
});

test("an update keeps the permissions and the descriptions, and gives the new permission to nobody", async (context) => {
  const older = readMigrations().slice(0, 51);
  const { path, team, open } = await place(context, { migrations: older });
  await team().close();
  writeIn(path, "update bot set description = 'kept'");
  await open(readMigrations());
  assert.deepEqual([rowsIn(path, "select bot, name from permission"), rowsIn(path, "select distinct description, description_version from bot")], [[[biscuit, "start cards"]], [["kept", 1]]]);
});

test("the description of a bot goes in one line, without what can't be seen", () => {
  assert.equal(descriptionOfBot(" reads\r\n\tthe \u2028 code\u0007\u200b\u001b[201~ "), "reads the code[201~");
  assert.equal(descriptionOfBot("\u200b \n"), "");
});

test("the command cleans the text, says each refusal and who gives the permission, and an empty text changes nothing", () => {
  const told: unknown[] = [];
  let answer: object = { kind: "described", version: 2 };
  const ask = createTeamChangeCommand({ looks: knownLooks, team: "/t/bin/guild", store: { rolesFor: () => null }, live: { chooseLeadAsBot: () => assert.fail(), chooseLookAsBot: () => assert.fail(), changeCategoriesAsBot: () => assert.fail(), describeAsBot: (asked) => (told.push(asked), answer as never) } });
  const describe = (description: string) => ask(7, { kind: "describeBot", bot: "biscuit", version: 1, description });
  assert.deepEqual(describe(" \n"), { kind: "refused", reason: "The description is empty. Only the user leaves a bot without one. Nothing was changed." });
  assert.deepEqual([describe("a\nb"), told], [{ kind: "botDescribed", bot: "biscuit", version: 2 }, [{ session: 7, name: "biscuit", version: 1, description: "a b" }]]);
  for (const [kind, text] of [["mayNotOrganize", /Only the user gives it, on the page/], ["notFound", /no bot biscuit/], ["beingRemoved", /being removed/], ["changed", /guild team show/], ["sameDescription", /already has/], ["descriptionTooLong", /300/]] as const) {
    answer = { kind };
    const refusal = describe("a");
    assert.ok(refusal?.kind === "refused" && text.test(refusal.reason) && refusal.reason.endsWith("Nothing was changed."), kind);
  }
  answer = { kind: "callerNotFound" };
  assert.deepEqual([describe("a"), ask(7, { kind: "showTeam" })], [null, null]);
});

test("a bot without the permission reads the descriptions of its project, and no text of before goes to it or to the log", async (context) => {
  const team = await teamIn(context);
  writeIn(team.path, `${sessions}; update bot set is_on = 1`);
  team.board.setOrganizer(2, true, 1);
  assert.equal(team.store.describeAsBot({ session: 2, name: "ant", version: 1, description: "is new" }, 5).kind, "described");
  const shown = await runAs(team, "t1", ["team", "show"]);
  assert.deepEqual(shown, { code: 0, errors: "", output: "Categories, version 1: none\nClasses: mage, warrior, hunter, master, smith, bard, druid, rogue, healer, apprentice\nColors: red, orange, yellow, lime, green, teal, blue, violet, pink, brown, chalk, stone\nant (you)  version 2  without a category  look version 1, class not chosen, color not chosen  lead version 1, answers to the user  is new\nbay  version 1  without a category  look version 1, class not chosen, color not chosen  lead version 1, answers to the user  is bay\ncod  version 1  without a category  look version 1, class not chosen, color not chosen  lead version 1, answers to the user  is cod\n" });
  assert.doesNotMatch((await runAs(team, "t2", ["bots"])).output + team.log.join(), /is ant/);
  assert.deepEqual((await Promise.all([["team"], ["team", "describe", "bay", "a"], ["team", "describe", "bay", "--version", "0", "a"], ["team", "describe", "bay", "--version", "1"]].map((words) => runAs(team, "t1", words)))).map(({ code }) => code), [2, 2, 2, 2]);
  assert.deepEqual(await runAs(team, "t1", ["team", "describe", "bay", "--version", "1", "a"]), { code: 1, output: "", errors: "The server doesn't follow the bots now. Nothing was changed.\n" });
});
