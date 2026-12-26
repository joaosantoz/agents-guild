import assert from "node:assert/strict";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { StartError } from "../server/configuration.ts";
import { teamOf } from "../server/main.ts";
import { rowsIn, temporaryFolder } from "./team-folders.ts";

const large = "9007199254740993";

async function damagedTeam(context: TestContext, damage: string) {
  const folder = join(temporaryFolder(context), "team");
  const configured = { folder, user: null, answersPermissions: false, answersQuestions: false, keepsAwake: false };
  const first = await teamOf(configured, []);
  first?.store.createProject({ name: "one", cardPrefix: "ONE" });
  await first?.close();
  const path = join(folder, "team.db");
  const database = new DatabaseSync(path);
  database.exec("pragma ignore_check_constraints = on; insert into bot (id, project, name, agent, folder, created_ms) values (1, 1, 'maple', 'claude', '/maple', 1), (2, 1, 'pebble', 'claude', '/pebble', 1)");
  database.exec(damage);
  database.close();
  const open = async () => {
    const team = await teamOf(configured, []);
    context.after(() => team?.close());
    return team ?? assert.fail("no team");
  };
  return { path, folder, open };
}

for (const [name, change] of [["at_ms", `at_ms = ${large}`], ["answer_ms", `answer_ms = ${large}`], ["seen_ms", `seen_ms = ${large}`], ["a negative time", `at_ms = -${large}`]] as const) {
  test(`the team opens without the last text that has a number too large, in ${name}`, async (context) => {
    const { open } = await damagedTeam(context, `insert or replace into said (bot, author, text, at_ms, answer, answer_ms, answer_conversation) values (1, 'self', 'hello', 1, 'a', 1, 'b'), (2, 'self', 'hello', 1, null, null, null); update said set ${change} where bot = 1`);
    const { said } = await open();
    assert.deepEqual([...said.all().keys()], [2]);
    assert.deepEqual(said.all().get(2)?.message, { author: { kind: "self" }, atMilliseconds: 1, text: "hello" });
  });
}

test("the team opens without the silence that has a number too large", async (context) => {
  const { open } = await damagedTeam(context, `insert into silence (bot, progress, since_ms) values (1, 'a', ${large}), (2, 'b', 5)`);
  assert.deepEqual((await open()).silences.all(), [{ bot: 2, progress: "b", sinceMilliseconds: 5, doing: null }]);
});

for (const [table, damage] of [["team", `update team set is_copy = ${large}`], ["restore", `insert into restore (restored_ms, old_team, cancelled_runs) values (${large}, 'old', 0)`]] as const) {
  test(`a number too large in ${table} stops the start, names the table and says how to go back`, async (context) => {
    const { path, folder, open } = await damagedTeam(context, damage);
    const before = rowsIn(path, "select id, cast(is_copy as text) from team");
    for (const _ of [1, 2]) await assert.rejects(open(), (error: Error) => {
      assert.ok(error instanceof StartError);
      assert.ok(error.message.startsWith(`team.folder: the table "${table}" of ${path} has a value that can't be read: `), error.message);
      assert.ok(error.message.endsWith(`To go back to a copy of ${join(folder, "copies")}, follow "Going back to a copy of the team" in the README`), error.message);
      return true;
    });
    assert.deepEqual(rowsIn(path, "select id, cast(is_copy as text) from team"), before);
  });
}
