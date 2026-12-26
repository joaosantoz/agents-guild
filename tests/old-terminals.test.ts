import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, renameSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { teamRoutes } from "../server/http/team.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";
import { world } from "./team-world.ts";

const day = "2026-01-01";

function putBack(folder: string, from = folder): void {
  ["team.db-wal", "team.db-shm"].forEach((name) => rmSync(join(folder, name), { force: true }));
  copyFileSync(join(from, "copies", `team-${day}.db`), join(folder, "team.db"));
}

async function restoredWorld(context: TestContext) {
  const place = await world(context);
  const { terminals, folder, open, stop } = place;
  const before = await open();
  await before.sessions.turnOn(1);
  await before.team.store.copyDaily(day);
  await before.sessions.turnOn(2);
  await stop();
  putBack(join(folder, "team"));
  const { sessions } = await open();
  const [ofAnt, ofBay] = terminals.live().map(({ session }) => session);
  return { ...place, sessions, ofAnt: ofAnt ?? assert.fail(), ofBay: ofBay ?? assert.fail(), oldOf: (bot: number) => sessions.oldTerminalOf(bot, terminals.records)?.terminal.session ?? null };
}

test("after a restored copy, the old terminal of each bot is known, also one opened after the copy, and nothing closes alone", async (context) => {
  const { sessions, terminals, ofAnt, ofBay, oldOf } = await restoredWorld(context);
  assert.deepEqual([oldOf(1), oldOf(2)], [ofAnt, ofBay]);
  await sessions.look(1);
  await sessions.look(2);
  assert.deepEqual(sessions.stateOf(1, null), { kind: "stuck", problem: { kind: "oldTerminal", address: "t1" } });
  assert.deepEqual(await sessions.turnOn(2), { kind: "oldTerminal", address: "t2" });
  assert.deepEqual([terminals.closed, terminals.opened.length], [[], 2]);
});

test("closing the old terminal brings back once a bot that was on, and leaves off one that was off", async (context) => {
  const { sessions, terminals, ofAnt, ofBay, oldOf, rows } = await restoredWorld(context);
  await sessions.look(1);
  assert.equal(await sessions.closeOldTerminal(1, ofAnt), "closed");
  await sessions.look(1);
  assert.equal(await sessions.closeOldTerminal(2, ofBay), "closed");
  await sessions.look(2);
  assert.deepEqual([terminals.closed, terminals.live().map(({ name }) => name?.at(-1)), oldOf(1), oldOf(2)], [["t1", "t2"], ["1"], null, null]);
  assert.deepEqual(rows("select bot, ended_ms is null from session order by id"), [[1, 0], [1, 1]]);
  assert.deepEqual(sessions.stateOf(2, null), { kind: "off", reason: null });
  assert.deepEqual(await sessions.turnOn(2), { kind: "turnedOn" });
});

test("a bot isn't removed while its old terminal is open, and is removed after the user closes it", async (context) => {
  const { sessions, terminals, ofAnt, rows } = await restoredWorld(context);
  const saved = () => rows("select is_on, removing_ms, removed_ms from bot where id = 1");
  const before = saved();
  assert.deepEqual(await sessions.remove(1), { kind: "oldTerminal", address: "t1" });
  assert.deepEqual([saved(), terminals.closed], [before, []]);
  terminals.isReachable = false;
  await assert.rejects(sessions.remove(1));
  assert.deepEqual(saved(), before);
  terminals.isReachable = true;
  await sessions.closeOldTerminal(1, ofAnt);
  assert.equal(await sessions.remove(1), "removed");
});

test("a bot of a restored team without an old terminal is removed as before", async (context) => {
  const { sessions, terminals } = await restoredWorld(context);
  terminals.change("t2", { isLive: false });
  assert.equal(await sessions.remove(2), "removed");
  assert.deepEqual(terminals.closed, []);
});

test("a removal that had begun in the copy waits until the user closes the old terminal", async (context) => {
  const { sessions, terminals, ofBay, rows, write } = await restoredWorld(context);
  write("update bot set removing_ms = 1, is_on = 0 where id = 2");
  await sessions.look(2);
  assert.deepEqual(sessions.stateOf(2, null), { kind: "stuck", problem: { kind: "oldTerminal", address: "t2" } });
  assert.deepEqual([rows("select removed_ms from bot where id = 2"), terminals.closed], [[[null]], []]);
  assert.equal(await sessions.closeOldTerminal(2, ofBay), "closed");
  assert.deepEqual(rows("select removed_ms is not null from bot where id = 2"), [[1]]);
});

test("the page is told which terminal to close, or that the terminals didn't answer", async () => {
  const removing = async (remove: () => Promise<unknown>) => {
    const route = teamRoutes({ remove } as never, {} as never).find(({ pattern }) => pattern === "/api/team/bots/:id/remove") ?? assert.fail();
    const { status, body } = await route.answer({ parameters: { id: "3" }, body: {} } as never);
    const { error } = body as { readonly error?: { readonly code: string; readonly address?: string } };
    return [status, error?.code, error?.address];
  };
  assert.deepEqual(await removing(async () => ({ kind: "oldTerminal", address: "t1" })), [409, "old_terminal", "t1"]);
  assert.deepEqual((await removing(() => Promise.reject(new Error("SECRET")))).slice(0, 2), [503, "terminals_unavailable"]);
  assert.equal((await removing(async () => "removed"))[0], 202);
});

const differences: Readonly<Record<string, Partial<Terminal>>> = {
  "of another team": { labels: { "guild.team": "another" } },
  "without the label of a team": { labels: {} },
  "with another name": { name: "bot-another-1" },
  "in another folder": { directory: "/" },
  "whose folder isn't known": { directory: "" },
  "created after the copy was put back": { session: { address: { machine: null, terminal: "t1" }, createdAtMilliseconds: 1_000_000 } },
  "of another machine": { session: { address: { machine: "far", terminal: "t1" }, createdAtMilliseconds: 1000 } },
  "without an agent": { command: ["/bin/zsh"], foregroundProgram: "zsh" },
  "that ended": { isLive: false },
};

for (const [title, changes] of Object.entries(differences)) {
  test(`a terminal ${title} isn't the old one, and isn't closed`, async (context) => {
    const { sessions, terminals, ofAnt, oldOf } = await restoredWorld(context);
    assert.deepEqual(oldOf(1), ofAnt);
    terminals.change("t1", changes);
    const { session } = terminals.records[0] ?? assert.fail();
    assert.equal(oldOf(1), null);
    assert.equal(await sessions.closeOldTerminal(1, session), "notOldTerminal");
    assert.deepEqual(terminals.closed, []);
  });
}

test("a request to close is refused for the terminal of another bot, one that changed, a bot that doesn't exist and a new terminal", async (context) => {
  const { sessions, terminals, ofAnt, ofBay } = await restoredWorld(context);
  assert.equal(await sessions.closeOldTerminal(1, ofBay), "notOldTerminal");
  assert.equal(await sessions.closeOldTerminal(1, { ...ofAnt, createdAtMilliseconds: ofAnt.createdAtMilliseconds + 1 }), "notOldTerminal");
  assert.equal(await sessions.closeOldTerminal(9, ofAnt), "notFound");
  assert.deepEqual(terminals.closed, []);
  await sessions.closeOldTerminal(1, ofAnt);
  assert.equal(await sessions.closeOldTerminal(1, terminals.live().at(-1)?.session ?? assert.fail()), "notOldTerminal");
  assert.deepEqual(terminals.closed, ["t1"]);
});

const identityOf = (folder: string) => `${statSync(folder).ino} ${folder}`;

async function teamIn(context: TestContext) {
  const root = temporaryFolder(context);
  const open = async (name: string, now = 5) => {
    const team = await openTeam({ rules: deliveryRules, folder: join(root, name), now: () => now });
    context.after(() => team.close().catch(() => undefined));
    return team;
  };
  const first = await open("first");
  await first.store.copyDaily(day);
  await first.close();
  return { root, open, id: first.id };
}

test("the old team is known only when the copy comes back to its own folder, and each restore keeps its own", async (context) => {
  const { root, open, id } = await teamIn(context);
  putBack(join(root, "first"));
  const second = await open("first", 7);
  assert.deepEqual(second.oldTeams, [{ id, restoredAtMilliseconds: 7 }]);
  await second.store.copyDaily(day);
  rmSync(join(root, "first", "copies", `team-${day}.db`));
  await second.store.copyDaily(day);
  await second.close();
  putBack(join(root, "first"));
  assert.deepEqual((await open("first", 9)).oldTeams, [{ id: second.id, restoredAtMilliseconds: 9 }, { id, restoredAtMilliseconds: 7 }]);
});

test("a copy opened in another folder, or made before the folder was saved, has no old team, and takes the folder where it is", async (context) => {
  const { root, open } = await teamIn(context);
  mkdirSync(join(root, "other"), { mode: 0o700 });
  putBack(join(root, "other"), join(root, "first"));
  const other = await open("other");
  assert.deepEqual(other.oldTeams, []);
  assert.deepEqual(rowsIn(join(root, "other", "team.db"), "select folder from team"), [[identityOf(join(root, "other"))]]);
  putBack(join(root, "first"));
  writeIn(join(root, "first", "team.db"), "update team set folder = null");
  assert.deepEqual((await open("first")).oldTeams, []);
  assert.deepEqual(rowsIn(join(root, "first", "team.db"), "select folder from team"), [[identityOf(join(root, "first"))]]);
});

test("a folder moved away with its server, and a new one with the same path, aren't the same folder", async (context) => {
  const { root, open } = await teamIn(context);
  renameSync(join(root, "first"), join(root, "moved"));
  mkdirSync(join(root, "first"), { mode: 0o700 });
  putBack(join(root, "first"), join(root, "moved"));
  assert.deepEqual((await open("first")).oldTeams, []);
});
