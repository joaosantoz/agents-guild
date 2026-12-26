import assert from "node:assert/strict";
import { mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { NewBot, Store } from "../server/core/ports/store.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

type Place = { readonly store: Store; readonly folder: string; readonly path: string; readonly bot: (changes?: Partial<NewBot>) => NewBot };

async function place(context: TestContext): Promise<Place> {
  const folder = temporaryFolder(context);
  ["Ant", "Bay"].forEach((name) => mkdirSync(join(folder, name)));
  const { store, close } = await openTeam({ rules: deliveryRules, folder: join(folder, "team"), now: () => 1 });
  context.after(close);
  assert.deepEqual(store.createProject({ name: "one", cardPrefix: "ONE" }), { kind: "created", id: 1 });
  return { store, folder, path: join(folder, "team", "team.db"), bot: (changes) => ({ project: 1, name: "ant", agent: "droid", folder: join(folder, "Ant"), description: "writes the tests", reusesFolder: false, ...changes }) };
}

test("a project has a name and a prefix of its own", async (context) => {
  const { store } = await place(context);
  assert.deepEqual(store.createProject({ name: "one", cardPrefix: "TWO" }), { kind: "nameTaken" });
  assert.deepEqual(store.createProject({ name: "two", cardPrefix: "ONE" }), { kind: "cardPrefixTaken" });
  assert.deepEqual(store.createProject({ name: "two", cardPrefix: "TWO" }), { kind: "created", id: 2 });
  assert.deepEqual(store.projects(), [{ id: 1, name: "one", cardPrefix: "ONE", sendsDuringWork: false }, { id: 2, name: "two", cardPrefix: "TWO", sendsDuringWork: false }]);
});

test("a bot is saved in its project, with a name and a folder of its own", async (context) => {
  const { store, folder, bot } = await place(context);
  store.createProject({ name: "two", cardPrefix: "TWO" });
  assert.deepEqual(store.createBot(bot(), 7), { kind: "created", id: 1 });
  assert.deepEqual(store.bots(1), [{ id: 1, project: 1, name: "ant", agent: "droid", folder: join(folder, "Ant"), description: "writes the tests", descriptionVersion: 1, look: { version: 1, class: null, color: null }, lead: { version: 1, bot: null, removed: null }, pinnedAtMilliseconds: null, archivedAtMilliseconds: null, isOn: false, createdAtMilliseconds: 7 }]);
  assert.deepEqual(store.bots(2), []);
  assert.deepEqual(store.createBot(bot({ folder: join(folder, "Bay") }), 8), { kind: "nameTaken" });
  assert.deepEqual(store.createBot(bot({ name: "bay" }), 8), { kind: "folderTaken" });
  assert.deepEqual(store.createBot(bot({ project: 9 }), 8), { kind: "projectNotFound" });
  ["Nothing", "team/team.db"].forEach((name) => assert.deepEqual(store.createBot(bot({ name: "bay", folder: join(folder, name) }), 8), { kind: "folderNotFound" }));
  assert.deepEqual(store.createBot(bot({ name: "bay", folder: "." }), 8), { kind: "folderNotFound" });
  assert.deepEqual(store.createBot(bot({ project: 2, folder: join(folder, "Bay") }), 8), { kind: "created", id: 2 });
});

test("a folder that is the one of another bot or of the team, or is nested with one of them, is refused", async (context) => {
  const { store, folder, bot } = await place(context);
  ["Ant/inside/more", "Ant-other", "team/inside"].forEach((name) => mkdirSync(join(folder, name), { recursive: true }));
  store.createBot(bot({ folder: join(folder, "Ant/inside") }), 1);
  const kindOf = (name: string) => store.createBot(bot({ name: "bay", folder: join(folder, name) }), 1).kind;
  symlinkSync(join(folder, "team/inside"), join(folder, "link"));
  assert.deepEqual(["Ant", "Ant/inside/more"].map(kindOf), ["folderOverlapsBot", "folderOverlapsBot"]);
  assert.deepEqual(["team", "team/inside", "link", ""].map(kindOf), ["folderOfTeam", "folderOfTeam", "folderOfTeam", "folderOfTeam"]);
  assert.equal(kindOf("Ant-other"), "created");
});

test("a bot keeps its id when its name changes", async (context) => {
  const { store, folder, bot } = await place(context);
  store.createBot(bot(), 1);
  store.createBot(bot({ name: "bay", folder: join(folder, "Bay") }), 1);
  assert.equal(store.renameBot(1, "bay"), "nameTaken");
  assert.equal(store.renameBot(1, "ant"), "renamed");
  assert.equal(store.renameBot(1, "cedar"), "renamed");
  assert.equal(store.renameBot(1, "dora"), "renamed");
  assert.equal(store.renameBot(9, "elm"), "notFound");
  assert.deepEqual(store.bots(1).map(({ id, name }) => [id, name]), [[1, "dora"], [2, "bay"]]);
});

test("a name that can't be written in the command or in the header is refused", async (context) => {
  const { store, bot } = await place(context);
  const refused = ["", " ", "a b", " a", "a ", "a,b", "a<b", "a>b", 'a"b', "a'b", "a`b", "a\nb", "a\tb", "a\0b", "a\u001bb", "a\u00a0b", "a\u200bb", "a\u202eb", "a\u2028b", "-a", "@a", "user", "App", "list", "cancel", "Everyone", "a".repeat(51), "ant\u034f", "ant\u3164", "ant\u115f", "\u2800", "user\ufe0f", ...[..."\\;|&$()*?[]{}!#~"].map((letter) => `a${letter}b`)];
  refused.forEach((name) => assert.deepEqual(store.createBot(bot({ name }), 1), { kind: "invalidName" }, JSON.stringify(name)));
  assert.equal(store.createBot(bot({ name: "jose\u0301-1.b@c" }), 1).kind, "created");
  assert.equal(store.bots(1)[0]?.name, "jos\u00e9-1.b@c");
  refused.forEach((name) => assert.equal(store.renameBot(1, name), "invalidName"));
  assert.equal(store.renameBot(1, "\u{1F600}".repeat(50)), "renamed");
});

test("a description changes, and has at most 300 characters", async (context) => {
  const { store, folder, bot } = await place(context);
  const longest = "\u{1F600}".repeat(300);
  store.createBot(bot(), 1);
  assert.deepEqual(store.createBot(bot({ name: "bay", folder: join(folder, "Bay"), description: `${longest}x` }), 1), { kind: "descriptionTooLong" });
  assert.equal(store.describeBot(1, longest, null, 1), "described");
  assert.equal(store.describeBot(1, `${longest}x`, null, 1), "descriptionTooLong");
  assert.equal(store.bots(1)[0]?.description, longest);
  store.removeBot(1, 9);
  assert.equal(store.describeBot(1, "other", null, 1), "notFound");
});

const delivery = (state: string) => `
  insert into session (bot, opened_ms) values (1, 1);
  insert into message (project, author, text, created_ms) values (1, 'user', 'x', 1), (1, 'user', 'y', 1);
  insert into delivery (message, project, bot) values (2, 1, 1), (1, 1, 1);
  insert into mark (text, delivery, kind, sending_ms) values ('m', 2, 'message', 1);
  update delivery set session = 1, mark = 'm', sending_ms = 1, state = '${state}' where id = 2;`;

test("the removal of a bot ends its session and every open delivery with the reason", async (context) => {
  const endings = { arrived: ["interrupted", "bot removed", 9], unconfirmed: ["cancelled", "bot removed, the message may have arrived", 9] };
  for (const [state, ending] of Object.entries(endings)) {
    const { store, path, bot } = await place(context);
    store.createBot(bot(), 1);
    writeIn(path, delivery(state));
    assert.equal(store.removeBot(1, 9), "removed");
    assert.deepEqual(rowsIn(path, "select state, reason, ended_ms from delivery order by id"), [["cancelled", "bot removed", 9], ending]);
    assert.deepEqual(rowsIn(path, "select ended_ms from session"), [[9]]);
    assert.deepEqual(store.bots(1), []);
    assert.equal(store.removeBot(1, 10), "notFound");
    assert.equal(store.renameBot(1, "other"), "notFound");
  }
});

test("a removal waits for a send that is on its way", async (context) => {
  const { store, path, bot } = await place(context);
  store.createBot(bot(), 1);
  writeIn(path, delivery("sending"));
  assert.equal(store.removeBot(1, 9), "sending");
  assert.deepEqual(rowsIn(path, "select state from delivery order by id"), [["waiting"], ["sending"]]);
  assert.equal(store.bots(1).length, 1);
  writeIn(path, "update delivery set state = 'unconfirmed' where state = 'sending'");
  assert.equal(store.removeBot(1, 9), "removed");
});

test("the removal of a bot leaves the deliveries of the others and the ones that ended", async (context) => {
  const { store, folder, path, bot } = await place(context);
  store.createBot(bot(), 1);
  store.createBot(bot({ name: "bay", folder: join(folder, "Bay") }), 1);
  writeIn(path, `${delivery("arrived")} update delivery set state = 'finished', ended_ms = 5 where state = 'arrived'; insert into session (bot, opened_ms) values (2, 1); insert into delivery (message, project, bot) values (1, 1, 2)`);
  store.removeBot(1, 9);
  assert.deepEqual(rowsIn(path, "select bot, state, ended_ms from delivery order by id"), [[1, "cancelled", 9], [1, "finished", 5], [2, "waiting", null]]);
  assert.deepEqual(rowsIn(path, "select ended_ms from session order by id"), [[9], [null]]);
});

test("a new bot with the name of a removed one has another id and none of its messages", async (context) => {
  const { store, folder, path, bot } = await place(context);
  store.createBot(bot(), 1);
  writeIn(path, delivery("arrived"));
  store.removeBot(1, 9);
  assert.deepEqual(store.createBot(bot({ folder: join(folder, "Bay") }), 10), { kind: "created", id: 2 });
  assert.deepEqual(rowsIn(path, "select count(*) from delivery where bot = 2"), [[0]]);
});

test("the folder of a removed bot is refused in any form, unless the user reuses it", async (context) => {
  const { store, folder, bot } = await place(context);
  store.createBot(bot(), 1);
  store.removeBot(1, 9);
  symlinkSync(join(folder, "Ant"), join(folder, "link"));
  ["Ant", "Ant/", "Bay/../Ant", "link"].forEach((name) => assert.deepEqual(store.createBot(bot({ folder: `${folder}/${name}` }), 10), { kind: "folderOfRemovedBot" }, name));
  assert.deepEqual(store.createBot(bot({ folder: join(folder, "link"), reusesFolder: true }), 10), { kind: "created", id: 2 });
  assert.equal(store.bots(1)[0]?.folder, join(folder, "Ant"));
});

test("on macOS the folder is the same with other capital letters", async (context) => {
  const { store, folder, bot } = await place(context);
  const other = join(folder, "aNT");
  if (process.platform !== "darwin") return context.skip("only on macOS");
  assert.equal(realpathSync.native(other), join(folder, "Ant"));
  store.createBot(bot({ folder: other }), 1);
  assert.equal(store.bots(1)[0]?.folder, join(folder, "Ant"));
  assert.deepEqual(store.createBot(bot({ name: "bay" }), 1), { kind: "folderTaken" });
  return undefined;
});
