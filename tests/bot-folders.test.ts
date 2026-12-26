import assert from "node:assert/strict";
import { chmodSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import type { ChangeFolderRequest, LookAtFolderAnswer } from "../contract/bot-folder.ts";
import { createAntigravityPlaces } from "../server/adapters/antigravity/places.ts";
import { createAntigravityUsage } from "../server/adapters/antigravity/usage.ts";
import { createClaude } from "../server/adapters/claude/agent.ts";
import { createCheckRunner } from "../server/adapters/checks/runner.ts";
import { createPlaces } from "../server/adapters/lines/places.ts";
import { createClaudeLimits } from "../server/adapters/claude/limits.ts";
import { createClaudeUsage } from "../server/adapters/claude/usage.ts";
import { createFolders } from "../server/adapters/files/folders.ts";
import { createBoard } from "../server/core/team/board.ts";
import { beginningsOf, type BotFolders, createBotFolders, type FolderConfirmed, type LookedAtFolder } from "../server/core/team/bot-folders.ts";
import { createCardChecks } from "../server/core/team/card-checks.ts";
import { createUsageReader } from "../server/core/team/usage-reading.ts";
import { botFolderRoutes } from "../server/http/bot-folders.ts";
import { parametersOf } from "../server/http/routes.ts";
import { world } from "./team-world.ts";

const first = "conversation-1";

// "ant" was on once, in "conversation-1", and is off. Its folder was moved to "cat".
async function moved(context: TestContext, { wasOn = true } = {}) {
  const w = await world(context);
  const { team, sessions } = await w.open();
  const [ant, bay, cat] = [join(w.folder, "ant"), join(w.folder, "bay"), join(w.folder, "cat")];
  if (wasOn) {
    await sessions.turnOn(1);
    await sessions.turnOff(1);
    await sessions.look(1);
  }
  renameSync(ant, cat);
  writeFileSync(join(cat, "AGENTS.md"), "# ant\n");
  const claude = createClaude(["claude"]);
  const conversations = {
    exists: async (place: string, conversation: string, looksAgain?: boolean) => {
      assert.equal(looksAgain, true);
      if (w.unreadable.has(place)) throw new Error("SECRET");
      return w.files.has(`${place} ${conversation}`);
    },
    find: assert.fail, read: assert.fail, readPage: assert.fail, positionOf: assert.fail,
  };
  const oldConversations = {
    list: async (place: string) => {
      if (w.unreadable.has(`${place} list`)) throw new Error("SECRET");
      return { conversations: w.old.ids.map((id) => ({ id, lastMessage: null })), unreadable: w.old.unreadable, hasMore: w.old.hasMore };
    },
    holderOf: async (conversation: string) => (conversation === first ? w.old.holder : null),
  };
  const runner = createCheckRunner({ environment: {} });
  const told = { changes: 0, usage: [] as number[], beforeChange: async (): Promise<unknown> => undefined };
  const folders = createBotFolders({
    store: team.botFolders, sessions: team.sessions, live: sessions, programs: new Map([["claude", { conversations, oldConversations }]]),
    terminals: w.terminals, agents: [claude], oldTeams: team.oldTeams, folders: createFolders(), runner,
    keepUsage: async (bot) => {
      told.usage.push(bot);
      await told.beforeChange();
    },
    onChange: () => void (told.changes += 1),
  });
  const look = (folder = cat, bot = 1, reusesFolder = false) => folders.look({ bot, folder, reusesFolder });
  const change = (changes: Partial<FolderConfirmed> = {}) => folders.change({ bot: 1, folder: cat, reusesFolder: false, from: ant, conversation: "goesOn", others: [], ...changes });
  const folderOf = (bot = 1) => team.sessions.bot(bot)?.folder;
  return { ...w, team, sessions, ant, bay, cat, folders, look, change, folderOf, told, runner };
}

function sending(write: (sql: string) => void): void {
  write("insert into message (id, project, author, text, created_ms) values (1, 1, 'user', 'hi', 1)");
  write("insert into delivery (id, message, project, bot) values (1, 1, 1, 1)");
  write("insert into mark (text, delivery, kind, sending_ms) values ('m', 1, 'message', 1)");
  write("update delivery set state = 'sending', session = 1, mark = 'm', sending_ms = 1");
}

const possible = (look: LookedAtFolder) => (look.kind === "possible" ? look : assert.fail(look.kind));

test("a bot whose folder was moved goes on with its conversation, its cards and its messages, and no file changes", async (context) => {
  const { files, look, change, folderOf, told, cat, sessions, terminals, rows, team } = await moved(context);
  files.add(`${cat} ${first}`);
  createBoard(team.board, () => 1).create({ kind: "user" }, { project: 1, title: "One", details: "", doneWhen: "", priority: null, cardKind: null, bot: 1, ideaOf: null });
  const seen = () => [readdirSync(cat), statSync(cat).mtimeMs];
  const before = seen();
  assert.deepEqual(await look(), { kind: "possible", folder: cat, isPresentThere: false, conversation: "goesOn", checks: [], hasInstructions: true, others: null });
  assert.equal(told.changes, 0);
  assert.deepEqual(await change(), { kind: "changed" });
  assert.deepEqual([folderOf(), told.changes, told.usage, seen()], [cat, 1, [1], before]);
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  assert.deepEqual([terminals.opened.at(-1)?.directory, terminals.opened.at(-1)?.command.slice(1)], [cat, ["--resume", first]]);
  assert.deepEqual(rows("select bot from card"), [[1]]);
});

test("a conversation that surely isn't there leads to a new one, or to the choice", async (context) => {
  const { look, change, team, sessions, terminals, old, cat } = await moved(context);
  assert.equal(possible(await look()).conversation, "beginsNew");
  old.ids = ["old-one"];
  assert.equal(possible(await look()).conversation, "choose");
  assert.deepEqual(await change({ conversation: "beginsNew" }), { kind: "folderChanged", bot: 1 });
  assert.deepEqual(await change({ conversation: "choose" }), { kind: "changed" });
  assert.deepEqual([team.sessions.lastConversation(1), team.sessions.wasUsed(1), sessions.canChoose(1)], [null, false, true]);
  assert.deepEqual(await sessions.turnOn(1), { kind: "conversationNotChosen" });
  assert.deepEqual(await sessions.turnOn(1, { conversation: "old-one", isConfirmed: true }), { kind: "turnedOn" });
  assert.deepEqual([terminals.opened.at(-1)?.directory, terminals.opened.at(-1)?.command.slice(1), team.sessions.lastConversation(1)], [cat, ["--resume", "old-one"], "old-one"]);
});

test("a bot that had messages can choose again after its conversation was lost", async (context) => {
  const { change, write, team, old } = await moved(context);
  sending(write);
  write("update delivery set state = 'finished', ended_ms = 2");
  assert.equal(team.sessions.wasUsed(1), true);
  old.ids = ["old-one"];
  assert.deepEqual(await change({ conversation: "choose" }), { kind: "changed" });
  assert.equal(team.sessions.wasUsed(1), false);
});

test("what can't be read is unknown, and the bot doesn't open before it can be read", async (context) => {
  const { look, change, unreadable, sessions, team, cat, files, terminals } = await moved(context);
  unreadable.add(cat);
  assert.equal(possible(await look()).conversation, "unknown");
  assert.deepEqual(await change({ conversation: "unknown" }), { kind: "changed" });
  assert.equal(team.sessions.lastConversation(1), first);
  assert.deepEqual(await sessions.turnOn(1), { kind: "conversationUnreadable" });
  assert.equal(terminals.opened.length, 1);
  unreadable.clear();
  files.add(`${cat} ${first}`);
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
  assert.deepEqual(terminals.opened.at(-1)?.command.slice(1), ["--resume", first]);
});

test("a lost conversation with a list that can't be read never becomes a new one in silence", async (context) => {
  const { look, change, unreadable, sessions, team, cat } = await moved(context);
  unreadable.add(`${cat} list`);
  assert.equal(possible(await look()).conversation, "unknown");
  assert.deepEqual(await change({ conversation: "unknown" }), { kind: "changed" });
  assert.equal(team.sessions.lastConversation(1), null);
  unreadable.add(cat);
  assert.deepEqual(await sessions.turnOn(1), { kind: "conversationUnreadable" });
});

test("a bot without a conversation says so, and a folder without instructions too", async (context) => {
  const { look, cat } = await moved(context, { wasOn: false });
  rmSync(join(cat, "AGENTS.md"));
  assert.deepEqual([possible(await look()).conversation, possible(await look()).hasInstructions], ["none", false]);
});

test("the folder has the rules of a new bot, without counting the bot itself", async (context) => {
  const { look, folder, bay, ant, cat, team, folderOf } = await moved(context);
  const kinds = async (...folders: readonly string[]) => Promise.all(folders.map(async (one) => (await look(one)).kind));
  writeFileSync(join(folder, "file"), "");
  assert.deepEqual(await kinds(ant, "cat", join(folder, "file"), bay, join(bay, "inside"), folder, join(folder, "team")), ["folderNotFound", "folderNotFound", "folderNotFound", "folderTaken", "folderOverlapsBot", "folderOfTeam", "folderOfTeam"]);
  mkdirSync(ant);
  assert.deepEqual(await kinds(ant, join(cat, "inside")), ["sameFolder", "possible"]);
  mkdirSync(join(ant, "deeper"));
  assert.deepEqual(await kinds(join(ant, "deeper")), ["possible"]);
  symlinkSync(cat, join(folder, "link"));
  assert.equal(possible(await look(join(folder, "link"))).folder, cat);
  if (realpathSync.native(join(folder, "CAT").replace(/CAT$/, "cat")) === cat && statSync(join(folder, "CAT"), { throwIfNoEntry: false })) assert.equal(possible(await look(join(folder, "CAT"))).folder, cat);
  team.store.removeBot(2, 5);
  assert.equal(team.sessions.bot(2), null);
  assert.deepEqual([(await look(bay)).kind, (await look(bay, 1, true)).kind, (await look(cat, 2)).kind, folderOf()], ["folderOfRemovedBot", "possible", "notFound", ant]);
});

test("a bot that is on, closing, busy or being removed refuses the change, and nothing changes", async (context) => {
  const { look, change, write, folderOf, ant, files, cat, told } = await moved(context);
  files.add(`${cat} ${first}`);
  sending(write);
  const refused = async (kind: string) => assert.deepEqual([(await look()).kind, (await change()).kind, folderOf()], [kind, kind, ant]);
  await refused("messageBeingSent");
  write("update delivery set state = 'finished', ended_ms = 2");
  write("insert into left_work (message, position, key, kind, started_ms, delivery) values (1, 1, 'k', 'command', 1, 1)");
  await refused("turnBeingRead");
  write("update left_work set done_ms = 1");
  write("update bot set is_on = 1 where id = 1");
  assert.equal((await look()).kind, "botIsOn");
  write("update bot set is_on = 0 where id = 1");
  write("update bot set removing_ms = 1 where id = 1");
  assert.equal((await look()).kind, "beingRemoved");
  assert.equal(told.changes, 0);
});

test("a change of model and a session that didn't end refuse it too", async (context) => {
  const { look, write } = await moved(context);
  write("update session set ended_ms = null where id = 1");
  assert.equal((await look()).kind, "stillClosing");
  write("update session set ended_ms = 1 where id = 1");
  write("insert into model_change (bot, request, model, effort, accepts, asked_ms, step_ms) values (1, '0a1b2c3d-0000-4000-8000-000000000001', 'm', 'high', 'wait', 1, 1)");
  assert.equal((await look()).kind, "modelChanging");
});

test("a conversation that is open in another program refuses the change, and terminals that don't answer do too", async (context) => {
  const { look, change, old, terminals, folderOf, ant, files, cat } = await moved(context);
  files.add(`${cat} ${first}`);
  old.holder = { process: 7, folder: "/elsewhere" };
  assert.deepEqual([await look(), await change()], [{ kind: "conversationOpen", process: 7, folder: "/elsewhere" }, { kind: "conversationOpen", process: 7, folder: "/elsewhere", bot: 1 }]);
  old.holder = null;
  terminals.isReachable = false;
  await assert.rejects(look());
  await assert.rejects(change());
  assert.equal(folderOf(), ant);
});

test("what became different after the page showed it changes nothing", async (context) => {
  const { change, folder, ant, cat, files, folderOf, told, write } = await moved(context);
  files.add(`${cat} ${first}`);
  symlinkSync(cat, join(folder, "link"));
  assert.deepEqual(await change({ from: "/elsewhere" }), { kind: "folderChanged", bot: 1 });
  assert.deepEqual(await change({ conversation: "beginsNew" }), { kind: "folderChanged", bot: 1 });
  assert.deepEqual(await change({ folder: join(folder, "link") }), { kind: "folderChanged", bot: 1 });
  told.beforeChange = async () => write("update bot set is_on = 1 where id = 1");
  assert.deepEqual(await change(), { kind: "botIsOn", bot: 1 });
  told.beforeChange = async () => write("update bot set is_on = 0 where id = 1");
  assert.deepEqual([folderOf(), told.changes], [ant, 0]);
});

test("of two changes at once one wins, for the same bot and for two bots to the same folder", async (context) => {
  const { folders, change, folder, bay, ant, cat, files, folderOf, sessions } = await moved(context);
  files.add(`${cat} ${first}`);
  const both = await Promise.all([change(), change()]);
  assert.deepEqual(both.map(({ kind }) => kind), ["changed", "sameFolder"]);
  const dog = join(folder, "dog");
  mkdirSync(dog);
  files.add(`${dog} ${first}`);
  const kinds = (await Promise.all([change({ from: cat, folder: dog }), folders.change({ bot: 2, folder: dog, reusesFolder: false, from: bay, conversation: "none", others: [] })])).map(({ kind }) => kind);
  assert.deepEqual([kinds.toSorted(), [folderOf(1), folderOf(2)].filter((one) => one === dog).length], [["changed", "folderTaken"], 1]);
  mkdirSync(ant);
  const turned = await Promise.all([folders.change({ bot: 2, folder: ant, reusesFolder: false, from: folderOf(2) ?? "", conversation: "none", others: [] }), sessions.turnOn(2)]);
  assert.deepEqual([turned.map(({ kind }) => kind), folderOf(2)], [["changed", "turnedOn"], ant]);
});

test("a new bot in the old folder isn't offered the conversation of the bot that left it", async (context) => {
  const { change, ant, cat, files, old, team, sessions } = await moved(context);
  files.add(`${cat} ${first}`);
  assert.deepEqual(await change(), { kind: "changed" });
  mkdirSync(ant);
  assert.equal(team.store.createBot({ project: 1, name: "newer", agent: "claude", folder: ant, description: "", reusesFolder: false }, 5).kind, "created");
  old.ids = [first, "old-one"];
  const offered = await sessions.offerConversations(3);
  assert.deepEqual(offered.kind === "offered" && offered.list.conversations.map(({ id }) => id), ["old-one"]);
  assert.deepEqual(await sessions.turnOn(3, { conversation: first, isConfirmed: true }), { kind: "conversationOfBot", bot: 1 });
  old.ids = [first];
  assert.deepEqual(await sessions.turnOn(3), { kind: "turnedOn" });
});

test("a message that waits stays in the queue, and goes to the bot in its new folder", async (context) => {
  const { change, cat, files, team, rows } = await moved(context);
  files.add(`${cat} ${first}`);
  team.queue.saveUserMessage({ project: 1, to: [1], text: "hi" }, 1);
  assert.deepEqual(await change(), { kind: "changed" });
  assert.deepEqual(rows("select state, bot from delivery"), [["waiting", 1]]);
  assert.equal(team.sessions.bot(1)?.folder, cat);
});

test("a Check has to be confirmed again, except the one of a card that is done", async (context) => {
  const { look, change, team, runner, files, cat, ant, folder } = await moved(context);
  files.add(`${cat} ${first}`);
  renameSync(cat, ant);
  const cards = createBoard(team.board, () => 1);
  const checks = createCardChecks({ board: team.board, store: team.checks, botsOf: team.store.bots, runner, teamFolder: join(folder, "team"), onChange: () => undefined, now: () => 1 });
  [1, 2, 3].forEach((number) => {
    cards.create({ kind: "user" }, { project: 1, title: `Card ${number}`, details: "", doneWhen: "", priority: null, cardKind: null, bot: 1, ideaOf: null });
    if (number < 3) assert.equal(checks.save({ project: 1, number }, { command: "true", folderIdentity: runner.identityOf(ant) ?? "", seen: null, isTeamDataConfirmed: false, allowsWorktree: false }), "saved");
  });
  cards.change({ kind: "user" }, { project: 1, number: 2 }, 1, { kind: "move", place: "done", before: null });
  renameSync(ant, cat);
  assert.deepEqual(possible(await look()).checks, ["ONE-1"]);
  assert.deepEqual(await change(), { kind: "changed" });
  assert.equal(checks.open({ project: 1, number: 1 })?.check?.state, "folderChanged");
});

test("the beginning that changed is what is left without the same end", () => {
  const cases = [
    ["/Users/ana/bots/walter", "/Users/ana/work/bots/walter", { from: "/Users/ana", to: "/Users/ana/work" }],
    ["/Users/ana/walter", "/Users/bob/walter", { from: "/Users/ana", to: "/Users/bob" }],
    ["/a/walter", "/walter", { from: "/a", to: "/" }],
    ["/walter", "/a/walter", { from: "/", to: "/a" }],
    ["/a/walter", "/a/other", null],
    ["/a/walter", "/a/walter", null],
  ] as const;
  cases.forEach(([from, to, expected]) => assert.deepEqual(beginningsOf(from, to), expected, from));
});

const at = (place: string, name: string) => join(place, "bots", name);

// The folder "home" of the user was moved to "copy", with the bots 3, 4 and 5 in it. The bot 5 has no folder there.
async function restored(context: TestContext) {
  const w = await moved(context);
  const [home, copy] = [join(w.folder, "home"), join(w.folder, "copy")];
  ["elm", "fir", "gum"].forEach((name) => {
    mkdirSync(at(home, name), { recursive: true });
    assert.equal(w.team.store.createBot({ project: 1, name, agent: "claude", folder: at(home, name), description: "", reusesFolder: false }, 5).kind, "created");
  });
  renameSync(home, copy);
  rmSync(at(copy, "gum"), { recursive: true });
  const elm = { bot: 3, folder: at(copy, "elm"), from: at(home, "elm"), conversation: "none", reusesFolder: false } as const;
  const fir = { bot: 4, folder: at(copy, "fir"), from: at(home, "fir"), conversation: "none" } as const;
  return { ...w, home, copy, elm, fir, foldersOf: () => [3, 4, 5].map((bot) => w.folderOf(bot)) };
}

test("the others that lost their folders in the same place are offered, and one that can't change says why", async (context) => {
  const { look, home, copy, elm, fir } = await restored(context);
  const { others } = possible(await look(elm.folder, 3));
  assert.deepEqual([others?.from, others?.to], [join(home, "bots"), join(copy, "bots")]);
  assert.deepEqual(others?.bots.map(({ bot, from, folder, look: seen }) => [bot, from, folder, seen.kind === "possible" ? seen.conversation : seen.kind]), [[4, fir.from, fir.folder, "none"], [5, at(home, "gum"), at(copy, "gum"), "folderNotFound"]]);
});

test("a bot that still has its folder, or that lost it in another place, isn't offered", async (context) => {
  const { look, home, elm, team } = await restored(context);
  mkdirSync(at(home, "fir"), { recursive: true });
  team.store.removeBot(5, 9);
  assert.equal(possible(await look(elm.folder, 3)).others, null);
});

test("all the marked bots change at once, each with its own conversation", async (context) => {
  const { folders, elm, fir, foldersOf, home, told, team } = await restored(context);
  assert.deepEqual(await folders.change({ ...elm, others: [fir] }), { kind: "changed" });
  assert.deepEqual([foldersOf(), told.usage, told.changes], [[elm.folder, fir.folder, at(home, "gum")], [3, 4], 1]);
  assert.equal(team.sessions.bot(3)?.isOn, false);
});

test("when one of them can't change, none does, and the answer has its number", async (context) => {
  const { folders, elm, fir, foldersOf, home, copy, told, write } = await restored(context);
  const before = foldersOf();
  const gum = { ...fir, bot: 5, folder: at(copy, "gum"), from: at(home, "gum") };
  assert.deepEqual(await folders.change({ ...elm, others: [fir, gum] }), { kind: "folderNotFound", bot: 5 });
  assert.deepEqual(await folders.change({ ...elm, others: [{ ...fir, conversation: "goesOn" }] }), { kind: "folderChanged", bot: 4 });
  assert.deepEqual(await folders.change({ ...elm, others: [{ ...fir, folder: elm.folder }] }), { kind: "folderTaken", bot: 3 });
  told.beforeChange = async () => write("update bot set is_on = 1 where id = 4");
  assert.deepEqual(await folders.change({ ...elm, others: [fir] }), { kind: "botIsOn", bot: 4 });
  assert.deepEqual([foldersOf(), told.changes], [before, 0]);
});

test("two bots trade folders, and two changes of the same bots at once don't wait for each other", async (context) => {
  const { folders, elm, fir, folderOf } = await restored(context);
  const { reusesFolder, ...other } = elm;
  const results = await Promise.all([folders.change({ ...elm, others: [fir] }), folders.change({ ...fir, reusesFolder, others: [other] })]);
  assert.deepEqual(results.map(({ kind }) => kind), ["changed", "sameFolder"]);
  const traded = { ...elm, from: elm.folder, folder: fir.folder, others: [{ ...fir, from: fir.folder, folder: elm.folder }] };
  assert.deepEqual(await folders.change(traded), { kind: "changed" });
  assert.deepEqual([folderOf(3), folderOf(4)], [fir.folder, elm.folder]);
});

function routes(folders: Partial<BotFolders>) {
  const all = botFolderRoutes({ look: async () => assert.fail(), change: async () => assert.fail(), ...folders });
  return async (path: string, body: unknown) => {
    for (const route of all) {
      const parameters = route.method === "POST" ? parametersOf(route.pattern, path) : null;
      if (parameters) return route.answer({ parameters, query: new URLSearchParams(), body });
    }
    return assert.fail("no route");
  };
}
const codeOf = ({ status, body }: { readonly status: number; readonly body?: unknown }) => `${status} ${(body as { readonly error?: { readonly code: string } } | undefined)?.error?.code}`;
const request: ChangeFolderRequest = { folder: "/b", reusesFolder: false, from: "/a", conversation: "goesOn", others: [] };

test("the routes refuse a request that isn't right, and each refusal has its own code", async () => {
  const send = routes({});
  for (const wrong of [null, {}, { ...request, folder: "" }, { ...request, folder: "/a\0" }, { ...request, folder: "x".repeat(4097) }, { ...request, reusesFolder: 1 }]) {
    assert.deepEqual([codeOf(await send("/api/team/bots/1/folder", wrong)), codeOf(await send("/api/team/bots/1/folder/look", wrong))], ["400 invalid_body", "400 invalid_body"]);
  }
  const other = { bot: 2, folder: "/d", from: "/c", conversation: "none" };
  const others = [null, [null], [{ ...other, bot: 0 }], [{ ...other, folder: 1 }], [{ ...other, conversation: "x" }], [other, other], [{ ...other, bot: 1 }], Array.from({ length: 501 }, (_item, index) => ({ ...other, bot: index + 2 }))];
  for (const wrong of [...others.map((given) => ({ ...request, others: given })), { ...request, from: 1 }, { ...request, conversation: "other" }]) assert.equal(codeOf(await send("/api/team/bots/1/folder", wrong)), "400 invalid_body");
  assert.equal(codeOf(await send("/api/team/bots/x/folder", request)), "404 bot_not_found");
  const codes = {
    notFound: "404 bot_not_found", beingRemoved: "409 being_removed", botIsOn: "409 bot_is_on", stillClosing: "409 still_closing", modelChanging: "409 model_changing", messageBeingSent: "409 message_being_sent", turnBeingRead: "409 turn_being_read",
    sameFolder: "409 same_folder", folderNotFound: "400 folder_not_found", folderOfTeam: "409 folder_of_team", folderTaken: "409 folder_taken", folderOverlapsBot: "409 folder_overlaps_bot", folderOfRemovedBot: "409 folder_of_removed_bot", oldTerminal: "409 old_terminal",
  } as const;
  for (const [kind, code] of Object.entries(codes)) {
    const refused = routes({ look: async () => ({ kind }) as never, change: async () => ({ kind }) as never });
    assert.deepEqual([codeOf(await refused("/api/team/bots/1/folder", request)), codeOf(await refused("/api/team/bots/1/folder/look", request))], [code, code]);
  }
});

test("the routes give what was found, the program that has the conversation, and the doubt", async () => {
  const look = { folder: "/b", isPresentThere: false, conversation: "goesOn", checks: ["ONE-1"], hasInstructions: true, others: null } as const;
  const asked: unknown[] = [];
  const send = routes({ look: async (one) => (asked.push(one), { kind: "possible", ...look }), change: async (one) => (asked.push(one), { kind: "changed" }) });
  assert.deepEqual([await send("/api/team/bots/3/folder/look", request), await send("/api/team/bots/3/folder", request)], [{ status: 200, body: look }, { status: 204 }]);
  assert.deepEqual(asked, [{ bot: 3, folder: "/b", reusesFolder: false }, { bot: 3, ...request }]);
  const open = await routes({ change: async () => ({ kind: "conversationOpen", process: 7, folder: "/c", bot: 3 }) })("/api/team/bots/3/folder", request);
  assert.deepEqual([codeOf(open), (open.body as { readonly error: { readonly process: number } }).error.process], ["409 conversation_open", 7]);
  const failing = routes({ look: () => Promise.reject(new Error("SECRET")), change: () => Promise.reject(new Error("SECRET")) });
  assert.deepEqual([codeOf(await failing("/api/team/bots/3/folder", request)), codeOf(await failing("/api/team/bots/3/folder/look", request))], ["503 terminals_unavailable", "503 terminals_unavailable"]);
  assert.equal(codeOf(await routes({ change: async () => ({ kind: "folderChanged", bot: 3 }) })("/api/team/bots/3/folder", request)), "409 folder_changed");
});

test("the route says the reason of each other bot, and of which bot a refusal is", async () => {
  const seen = { folder: "/b/x", isPresentThere: false, conversation: "none", checks: [], hasInstructions: true } as const;
  const bots = [{ bot: 4, from: "/a/y", folder: "/b/y", look: { kind: "possible", ...seen, folder: "/b/y" } }, { bot: 5, from: "/a/z", folder: "/b/z", look: { kind: "folderNotFound" } }] as const;
  const answer = await routes({ look: async () => ({ kind: "possible", ...seen, others: { from: "/a", to: "/b", bots } }) })("/api/team/bots/3/folder/look", request);
  assert.deepEqual((answer.body as LookAtFolderAnswer).others, { from: "/a", to: "/b", bots: [
    { bot: 4, from: "/a/y", folder: "/b/y", conversation: "none", checks: [], hasInstructions: true, problem: null },
    { bot: 5, from: "/a/z", folder: "/b/z", problem: { code: "folder_not_found", message: "This folder doesn't exist or can't be reached. Give its whole path." } },
  ] });
  const refused = await routes({ change: async () => ({ kind: "botIsOn", bot: 5 }) })("/api/team/bots/3/folder", request);
  assert.deepEqual([codeOf(refused), (refused.body as { readonly error: { readonly bot: number } }).error.bot], ["409 bot_is_on", 5]);
});

// Where each program keeps one conversation of a folder, and the reader of its tokens.
const kept = {
  claude: (home: string, folder: string) => {
    const place = join(home, ".claude", "projects", folder.replace(/[^a-zA-Z0-9]/g, "-"));
    mkdirSync(place, { recursive: true });
    writeFileSync(join(place, `${first}.jsonl`), `${JSON.stringify({ cwd: folder })}\n`);
    return { files: createClaudeUsage(home), path: join(place, `${first}.jsonl`) };
  },
  antigravity: (home: string, folder: string) => {
    const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const root = join(home, ".gemini", "antigravity-cli");
    const place = join(root, "brain", id, ".system_generated", "logs");
    mkdirSync(place, { recursive: true });
    writeFileSync(join(place, "transcript_full.jsonl"), "{}\n");
    writeFileSync(join(root, "history.jsonl"), `${JSON.stringify({ workspace: folder, conversationId: id })}\n`);
    return { files: createAntigravityUsage(home), path: join(place, "transcript_full.jsonl") };
  },
};

for (const [program, keep] of Object.entries(kept)) {
  test(`a bot leaves a folder that can't be reached, and its conversation and its tokens go with it: ${program}`, { skip: process.getuid?.() === 0 }, async (context) => {
    for (const target of ["ant", join("shut", "in"), "x".repeat(300), join("file", "in")]) {
      const { files, change, folderOf, told, ant, cat, team, folder } = await moved(context);
      files.add(`${cat} ${first}`);
      const source = keep(folder, ant);
      const usage = createUsageReader({ store: team.usage, sources: new Map([["claude", { files: source.files, readLimits: createClaudeLimits(folder) }]]), now: () => 1, after: () => () => undefined, onChange: () => undefined, onError: assert.fail });
      told.beforeChange = () => usage.keepFilesOf(1);
      mkdirSync(join(folder, "shut"));
      writeFileSync(join(folder, "file"), "");
      symlinkSync(join(folder, target), ant);
      chmodSync(join(folder, "shut"), 0);
      try {
        assert.deepEqual(await change(), { kind: "changed" }, target.slice(0, 10));
      } finally {
        chmodSync(join(folder, "shut"), 0o700);
      }
      assert.equal(folderOf(), cat);
      assert.equal(team.usage.file(source.path)?.bot, 1);
    }
  });
}

test("the conversations of a folder that fails in another way aren't looked for", async (context) => {
  const { folder } = await world(context);
  const places = createPlaces({ root: folder, folderName: () => "place" });
  await assert.rejects(places.placeOf("a\0b"), { code: "ERR_INVALID_ARG_VALUE" });
  await assert.rejects(createAntigravityPlaces(folder).filesOf("a\0b"), { code: "ERR_INVALID_ARG_VALUE" });
});
