import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, realpathSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createClaudeOldConversations } from "../server/adapters/claude/old-conversations.ts";
import { createProcesses } from "../server/adapters/ps/processes.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import type { Choice } from "../server/core/team/old-conversations.ts";
import { temporaryFolder } from "./team-folders.ts";
import { world as teamWorld } from "./team-world.ts";

const start = Date.parse("2026-12-20T10:00:00.000Z");
const at = (minutes: number) => new Date(start + minutes * 60_000).toISOString();
const wrote = (cwd: string, content: unknown, minutes = 0) => JSON.stringify({ type: "user", uuid: randomUUID(), cwd, timestamp: at(minutes), message: { role: "user", content } });
const replied = (cwd: string, text: string, minutes = 0) => JSON.stringify({ type: "assistant", uuid: randomUUID(), cwd, timestamp: at(minutes), message: { role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text }] } });
const output = (cwd: string, length: number) => wrote(cwd, [{ type: "tool_result", tool_use_id: "x", content: "o".repeat(length) }], 99);

function files(context: TestContext) {
  const home = realpathSync(temporaryFolder(context));
  const folder = join(home, "bots", "ant-one");
  mkdirSync(folder, { recursive: true });
  const place = join(home, ".claude", "projects", folder.replaceAll(/[^a-zA-Z0-9]/g, "-"));
  const marks = join(home, ".claude", "sessions");
  mkdirSync(marks, { recursive: true });
  const starts = new Map<number, number>();
  const old = createClaudeOldConversations(home, async (process) => starts.get(process) ?? null);
  const save = (lines: readonly string[], id: string = randomUUID()) => {
    mkdirSync(place, { recursive: true });
    writeFileSync(join(place, `${id}.jsonl`), lines.map((line) => `${line}\n`).join(""));
    return id;
  };
  const mark = (process: number, changes: object = {}, name = `${process}.json`) => writeFileSync(join(marks, name), JSON.stringify({ pid: process, sessionId: "one", cwd: "/w", startedAt: start, ...changes }));
  return { home, folder, place, marks, starts, old, save, mark, texts: async () => (await old.list(folder)).conversations.map(({ lastMessage }) => lastMessage?.text ?? null) };
}

test("a folder without conversations has an empty list", async (context) => {
  const { old, folder, place } = files(context);
  assert.deepEqual(await old.list(folder), { conversations: [], unreadable: 0, hasMore: false });
  mkdirSync(place, { recursive: true });
  assert.deepEqual(await old.list(folder), { conversations: [], unreadable: 0, hasMore: false });
});

test("twenty conversations come by the time of the last message, never by the date of the file", async (context) => {
  const { folder, place, save, texts } = files(context);
  for (const minutes of Array.from({ length: 20 }, (_item, index) => index)) {
    const id = save([wrote(folder, "first"), replied(folder, `answer ${minutes}`, minutes)]);
    utimesSync(join(place, `${id}.jsonl`), 1000 - minutes, 1000 - minutes);
  }
  assert.deepEqual(await texts(), Array.from({ length: 20 }, (_item, index) => `answer ${19 - index}`));
});

test("only the 50 files that changed last are read, and the list says that there are more", async (context) => {
  const { old, folder, place, save } = files(context);
  const oldest = save([wrote(folder, "oldest")]);
  utimesSync(join(place, `${oldest}.jsonl`), 1, 1);
  for (let count = 0; count < 49; count += 1) save([wrote(folder, "x")]);
  assert.equal((await old.list(folder)).hasMore, false);
  save([wrote(folder, "x")]);
  const { conversations, hasMore } = await old.list(folder);
  assert.deepEqual([conversations.length, hasMore, conversations.some(({ id }) => id === oldest)], [50, true, false]);
});

test("the last message is what a person or the bot wrote, and a broken line is skipped", async (context) => {
  const { old, folder, save } = files(context);
  const id = save([wrote(folder, "hello\u001b[31m\n  \u202ered"), replied(folder, "x".repeat(300), 1), wrote(folder, "<command-name>/clear</command-name>", 2), output(folder, 10), '{"type":"user","mess']);
  assert.deepEqual((await old.list(folder)).conversations, [{ id, lastMessage: { author: "bot", atMilliseconds: start + 60_000, text: "x".repeat(200) } }]);
  save([wrote(folder, "hello\u001b[31m\n  \u202ered", 5)]);
  assert.deepEqual((await old.list(folder)).conversations[0]?.lastMessage, { author: "user", atMilliseconds: start + 300_000, text: "hello [31m red" });
});

test("a message is found up to 8 MB from the end, and a conversation without one is still listed", async (context) => {
  const { folder, save, texts } = files(context);
  const megabyte = 1024 * 1024;
  const id = save([wrote(folder, "far"), ...Array.from({ length: 7 }, () => output(folder, megabyte))]);
  assert.deepEqual(await texts(), ["far"]);
  save([wrote(folder, "far"), ...Array.from({ length: 9 }, () => output(folder, megabyte))], id);
  assert.deepEqual(await texts(), [null]);
});

test("a conversation whose first message is longer than 1 MB is listed", async (context) => {
  const { folder, save, texts } = files(context);
  save([wrote(folder, "p".repeat(2 * 1024 * 1024)), replied(folder, "a picture", 1)]);
  assert.deepEqual(await texts(), ["a picture"]);
});

test("a file that is broken or empty is counted, and the others are listed", async (context) => {
  const { old, folder, place, save } = files(context);
  save(["not json"]);
  const empty = save(["x"]);
  truncateSync(join(place, `${empty}.jsonl`));
  save([wrote(folder, "good")]);
  const { conversations, unreadable } = await old.list(folder);
  assert.deepEqual([conversations.map(({ lastMessage }) => lastMessage?.text), unreadable], [["good"], 2]);
});

test("a conversation of another folder that shares the place is never listed, and one that later worked elsewhere is", async (context) => {
  const { home, folder, save, texts } = files(context);
  const other = join(home, "bots", "ant", "one");
  mkdirSync(other, { recursive: true });
  save([wrote(other, "of another"), wrote(folder, "then here", 1)]);
  save([wrote(folder, "began here"), wrote(join(folder, "inside"), "then inside", 1)]);
  assert.deepEqual(await texts(), ["then inside"]);
});

test("links and names that aren't of a conversation are never read", async (context) => {
  const { home, folder, place, save, old } = files(context);
  writeFileSync(join(home, "outside"), `${wrote(folder, "SECRET")}\n`);
  mkdirSync(place, { recursive: true });
  symlinkSync(join(home, "outside"), join(place, `${randomUUID()}.jsonl`));
  save([wrote(folder, "SECRET")], "agent-1");
  assert.deepEqual(await old.list(folder), { conversations: [], unreadable: 0, hasMore: false });
});

test("a place that is a link has no conversations", async (context) => {
  const { home, folder, place, old } = files(context);
  mkdirSync(join(home, "outside"));
  writeFileSync(join(home, "outside", `${randomUUID()}.jsonl`), `${wrote(folder, "SECRET")}\n`);
  mkdirSync(join(place, ".."), { recursive: true });
  symlinkSync(join(home, "outside"), place);
  assert.deepEqual((await old.list(folder)).conversations, []);
});

test("a mark proves that a conversation is open only while its own process lives", async (context) => {
  const { old, mark, starts } = files(context);
  assert.equal(await old.holderOf("one"), null);
  mark(70);
  assert.equal(await old.holderOf("one"), null);
  starts.set(70, start - 600);
  assert.deepEqual(await old.holderOf("one"), { process: 70, folder: "/w" });
  assert.equal(await old.holderOf("two"), null);
  starts.set(70, start + 1000);
  assert.deepEqual(await old.holderOf("one"), { process: 70, folder: "/w" });
  starts.set(70, start + 1001);
  assert.equal(await old.holderOf("one"), null);
});

test("a mark with another form proves nothing, and doesn't hide a good one", async (context) => {
  const { home, marks, old, mark, starts } = files(context);
  [70, 71, 72, 73, 74].forEach((process) => starts.set(process, start));
  mark(70, { pid: 71 });
  mark(71, { startedAt: "x" });
  writeFileSync(join(marks, "72.json"), "not json");
  writeFileSync(join(home, "mark"), JSON.stringify({ pid: 73, sessionId: "one", cwd: "/w", startedAt: start }));
  symlinkSync(join(home, "mark"), join(marks, "73.json"));
  mark(74, {}, "74.key");
  assert.equal(await old.holderOf("one"), null);
  mark(74);
  assert.equal((await old.holderOf("one"))?.process, 74);
});

test("ps gives when a process began, and nothing for one that ended", async () => {
  const { startOf } = createProcesses();
  const began = Date.now() - process.uptime() * 1000;
  assert.ok(Math.abs(((await startOf(process.pid)) ?? 0) - began) < 3000);
  assert.equal(await startOf(999_999_999), null);
});

const [one, two] = ["one", "two"] as const;
const idle: Terminal["status"] = { state: "idle", program: "claude-code", blockedKind: null, message: null };
const confirmed = (conversation: string | null): Choice => ({ conversation, isConfirmed: true });
const failed = { reason: "exited", exitCode: 1 } as const;

async function world(context: TestContext) {
  const place = await teamWorld(context);
  place.old.ids = [one, two];
  const has = (...ids: readonly string[]) => ids.forEach((id) => place.files.add(`${join(place.folder, "ant")} ${id}`));
  has(one, two);
  return { ...place, has, commands: () => place.terminals.opened.map(({ command }) => command.slice(1, 3)) };
}

test("a chosen conversation opens after the user confirmed, and nothing opens before", async (context) => {
  const { start: begin, terminals, commands, rows } = await world(context);
  const sessions = await begin();
  assert.deepEqual(await sessions.offerConversations(1), { kind: "offered", present: null, list: { conversations: [one, two].map((id) => ({ id, lastMessage: null })), unreadable: 0, hasMore: false } });
  assert.deepEqual(await sessions.turnOn(1, { conversation: one, isConfirmed: false }), { kind: "confirmationNeeded" });
  assert.deepEqual([terminals.opened.length, rows("select count(*) from session")], [0, [[0]]]);
  assert.deepEqual(await sessions.turnOn(1, confirmed(one)), { kind: "turnedOn" });
  assert.deepEqual(commands(), [["--resume", one]]);
  assert.deepEqual(rows("select conversation, is_chosen from session"), [[one, 1]]);
});

test("an id that isn't in the list is refused, and a new conversation needs no confirmation", async (context) => {
  const { start: begin, commands } = await world(context);
  const sessions = await begin();
  assert.deepEqual(await sessions.turnOn(1, confirmed("three")), { kind: "conversationNotFound" });
  assert.deepEqual(await sessions.turnOn(1, { conversation: null, isConfirmed: false }), { kind: "turnedOn" });
  assert.deepEqual(commands(), [["--session-id", "conversation-1"]]);
});

test("the proof that it is open refuses also what was confirmed, and one that can't be read asks", async (context) => {
  const { start: begin, old, terminals } = await world(context);
  const sessions = await begin();
  old.holder = { process: 70, folder: "/w" };
  for (const isConfirmed of [true, false]) assert.deepEqual(await sessions.turnOn(1, { conversation: one, isConfirmed }), { kind: "conversationOpen", process: 70, folder: "/w" });
  old.failsHolder = true;
  assert.deepEqual(await sessions.turnOn(1, { conversation: one, isConfirmed: false }), { kind: "confirmationNeeded" });
  assert.equal(terminals.opened.length, 0);
});

test("a proof that appears just before the opening refuses it", async (context) => {
  const { start: begin, old, terminals, rows } = await world(context);
  const sessions = await begin();
  old.onHolder = () => void (old.holder = { process: 70, folder: "/w" });
  assert.deepEqual(await sessions.turnOn(1, confirmed(one)), { kind: "conversationOpen", process: 70, folder: "/w" });
  assert.deepEqual([terminals.opened.length, rows("select count(*) from session")], [0, [[0]]]);
});

test("a conversation of another bot is refused, and one of a removed bot isn't", async (context) => {
  const { start: begin, write } = await world(context);
  const sessions = await begin();
  write(`insert into session (bot, opened_ms, conversation, ended_ms) values (2, 1, '${one}', 2)`);
  assert.deepEqual(await sessions.turnOn(1, confirmed(one)), { kind: "conversationOfBot", bot: 2 });
  write("update bot set removed_ms = 3 where id = 2");
  assert.deepEqual(await sessions.turnOn(1, confirmed(one)), { kind: "turnedOn" });
});

test("a message is followed in the chosen conversation of a removed bot", async (context) => {
  const { start: begin, write, found } = await world(context);
  const sessions = await begin();
  write(`insert into session (bot, opened_ms, conversation, ended_ms) values (2, 1, '${one}', 2); update bot set removed_ms = 3 where id = 2`);
  await sessions.turnOn(1, confirmed(one));
  Object.assign(found, { conversation: one, arrivedAtMilliseconds: 2_000_000 });
  assert.equal((await sessions.followConversation(1, "mark", 0))?.conversation, one);
});

// A message in a session of the bot, as the queue saves it.
const deliveryIn = (session: number, state: "sending" | "finished" = "finished") => `begin; pragma defer_foreign_keys = on;
  insert into message (id, project, author, text, created_ms) values (1, 1, 'user', 'hello', 1);
  insert into delivery (id, message, project, bot, state, session, mark, sending_ms, ended_ms) values (1, 1, 1, 1, '${state}', ${session}, 'm1', 1, ${state === "finished" ? 2 : "null"});
  insert into mark (text, delivery, kind, sending_ms) values ('m1', 1, 'message', 1); commit`;

test("a bot that was ready chooses again until a message begins to go, and the one left behind stays in the list", async (context) => {
  const { start: begin, terminals, commands, rows, write } = await world(context);
  const sessions = await begin();
  await sessions.turnOn(1, confirmed(one));
  terminals.change("t1", { status: idle });
  await sessions.look(1);
  const offered = await sessions.offerConversations(1);
  assert.deepEqual([offered.kind === "offered" && offered.present, sessions.canChoose(1)], [{ id: one, isNew: false }, true]);
  await sessions.turnOff(1);
  assert.deepEqual(await sessions.turnOn(1, confirmed(two)), { kind: "turnedOn" });
  assert.deepEqual([commands(), rows("select conversation from session order by id")], [[["--resume", one], ["--resume", two]], [[one], [two]]]);
  write(deliveryIn(2, "sending"));
  assert.deepEqual([await sessions.offerConversations(1), sessions.canChoose(1)], [{ kind: "conversationNotOffered" }, false]);
  for (const change of ["state = 'unconfirmed'", "state = 'failed', ended_ms = 2", "state = 'finished', ended_ms = 2"]) {
    write(`update delivery set ${change}`);
    assert.equal(sessions.canChoose(1), false);
  }
  await sessions.turnOff(1);
  assert.deepEqual(await sessions.turnOn(1, confirmed(one)), { kind: "conversationNotOffered" });
  assert.deepEqual(await sessions.offerConversations(9), { kind: "notFound" });
});

test("a send that was refused lets the user choose again", async (context) => {
  const { start: begin, write } = await world(context);
  const sessions = await begin();
  await sessions.turnOn(1, confirmed(one));
  write(deliveryIn(1, "sending"));
  assert.equal(sessions.canChoose(1), false);
  write("update delivery set state = 'waiting', session = null, mark = null, sending_ms = null");
  assert.equal(sessions.canChoose(1), true);
});

test("a message that begins to go while the choice is looked at, or just before the opening, wins", async (context) => {
  for (const moment of [1, 2]) {
    const { start: begin, old, write, terminals, rows } = await world(context);
    const sessions = await begin();
    await sessions.turnOn(1, confirmed(one));
    await sessions.turnOff(1);
    let looks = 0;
    old.onHolder = () => void ((looks += 1) === moment && write(deliveryIn(1)));
    assert.deepEqual(await sessions.turnOn(1, confirmed(two)), { kind: "conversationNotOffered" });
    assert.deepEqual([looks, terminals.opened.length, rows("select count(*) from session"), rows("select is_on from bot where id = 1")], [2, 1, [[1]], [[0]]]);
  }
});

test("a conversation that was ready before is looked for in other programs again when it is chosen again", async (context) => {
  const { start: begin, old, terminals } = await world(context);
  const sessions = await begin();
  await sessions.turnOn(1, confirmed(one));
  terminals.change("t1", { status: idle });
  await sessions.look(1);
  await sessions.turnOff(1);
  let looks = 0;
  old.onHolder = () => void ((looks += 1) === 1 && (old.holder = { process: 70, folder: "/w" }));
  assert.deepEqual(await sessions.turnOn(1, confirmed(one)), { kind: "conversationOpen", process: 70, folder: "/w" });
});

test("a new conversation is the present one and not in the list, and is there after another choice", async (context) => {
  const { start: begin, old, has } = await world(context);
  const sessions = await begin();
  await sessions.turnOn(1, confirmed(null));
  old.ids = [one, two, "conversation-1"];
  has("conversation-1");
  const seen = async () => {
    const offered = await sessions.offerConversations(1);
    return offered.kind === "offered" && [offered.present, offered.list.conversations.map(({ id }) => id)];
  };
  assert.deepEqual(await seen(), [{ id: "conversation-1", isNew: true }, [one, two]]);
  await sessions.turnOff(1);
  await sessions.turnOn(1, confirmed(one));
  assert.deepEqual(await seen(), [{ id: one, isNew: false }, [one, two, "conversation-1"]]);
});

test("a session without a conversation, from an import, is no use of the bot and no choice", async (context) => {
  const { start: begin, write, terminals } = await world(context);
  const sessions = await begin();
  write("insert into session (bot, opened_ms, ended_ms) values (1, 1, 2)");
  write(deliveryIn(1));
  assert.equal(sessions.canChoose(1), true);
  assert.deepEqual(await sessions.turnOn(1), { kind: "conversationNotChosen" });
  assert.equal(terminals.opened.length, 0);
  assert.deepEqual(await sessions.turnOn(1, confirmed(one)), { kind: "turnedOn" });
});

test("a bot with old conversations, or files that weren't read, isn't turned on without a choice", async (context) => {
  const { start: begin, old, terminals, rows } = await world(context);
  const sessions = await begin();
  for (const list of [{ ids: [one] }, { ids: [], unreadable: 1 }, { unreadable: 0, hasMore: true }]) {
    Object.assign(old, list);
    assert.deepEqual([await sessions.turnOn(1), await sessions.refusalOf(1)], [{ kind: "conversationNotChosen" }, { kind: "conversationNotChosen" }]);
  }
  assert.deepEqual([terminals.opened.length, rows("select count(*) from session"), sessions.stateOf(1, null)], [0, [[0]], { kind: "off", reason: null }]);
  Object.assign(old, { hasMore: false, lists: 0 });
  assert.deepEqual([await sessions.turnOn(1), old.lists], [{ kind: "turnedOn" }, 1]);
});

test("a bot that is on without a session goes off with its reason, and stays so when the server starts again", async (context) => {
  const place = await world(context);
  const sessions = await place.start();
  place.write("update bot set is_on = 1 where id = 1");
  await sessions.look(1);
  const seen = (now: typeof sessions) => [now.stateOf(1, null), now.canChoose(1), place.terminals.opened.length];
  assert.deepEqual(seen(sessions), [{ kind: "off", reason: "conversation not chosen" }, true, 0]);
  assert.deepEqual(place.rows("select off_reason, off_without_choice from bot where id = 1"), [["terminal closed", 1]]);
  await place.stop();
  const again = await place.start();
  await again.look(1);
  assert.deepEqual([...seen(again), place.old.lists], [{ kind: "off", reason: "conversation not chosen" }, true, 0, 1]);
  assert.deepEqual(await again.turnOn(1, confirmed(two)), { kind: "turnedOn" });
  assert.notEqual(again.stateOf(1, null)?.kind, "off");
});

test("a bot that already has a conversation here opens without a choice, and the list isn't read", async (context) => {
  const { start: begin, old, commands } = await world(context);
  const sessions = await begin();
  await sessions.turnOn(1, confirmed(null));
  await sessions.turnOff(1);
  old.lists = 0;
  assert.deepEqual([await sessions.turnOn(1), old.lists, commands().length], [{ kind: "turnedOn" }, 0, 2]);
});

test("a program that ends before the chosen conversation was ready leaves the bot off, and the user chooses again", async (context) => {
  const { start: begin, terminals, commands } = await world(context);
  const sessions = await begin();
  await sessions.turnOn(1, confirmed(one));
  terminals.finish("t1", failed);
  await sessions.look(1);
  assert.deepEqual(sessions.stateOf(1, null), { kind: "off", reason: "conversation not opened" });
  await sessions.look(1);
  assert.equal(terminals.opened.length, 1);
  assert.equal((await sessions.offerConversations(1)).kind, "offered");
  assert.deepEqual(await sessions.turnOn(1, confirmed(two)), { kind: "turnedOn" });
  assert.deepEqual(commands(), [["--resume", one], ["--resume", two]]);
});

test("a computer that restarts before the chosen conversation was ready opens it again, and doesn't blame the conversation", async (context) => {
  const { start: begin, terminals, commands } = await world(context);
  const sessions = await begin();
  await sessions.turnOn(1, confirmed(one));
  terminals.finish("t1", { reason: "serverDied", exitCode: null });
  await sessions.look(1);
  assert.deepEqual(commands(), [["--resume", one], ["--resume", one]]);
});

test("a chosen conversation that was never ready is confirmed again before the bot is turned on", async (context) => {
  const { start: begin, terminals } = await world(context);
  const sessions = await begin();
  await sessions.turnOn(1, confirmed(one));
  await sessions.turnOff(1);
  assert.deepEqual(await sessions.turnOn(1), { kind: "confirmationNeeded" });
  assert.equal(terminals.opened.length, 1);
  assert.deepEqual(await sessions.turnOn(1, confirmed(one)), { kind: "turnedOn" });
  terminals.change("t2", { status: idle });
  await sessions.look(1);
  await sessions.turnOff(1);
  assert.deepEqual(await sessions.turnOn(1), { kind: "turnedOn" });
});

test("a choice for a bot that is on is refused, and one that comes while its last terminal ends is looked at after it", async (context) => {
  const { start: begin, terminals } = await world(context);
  const sessions = await begin();
  await sessions.turnOn(1, confirmed(one));
  assert.deepEqual(await sessions.turnOn(1, confirmed(two)), { kind: "conversationNotOffered" });
  assert.equal(await sessions.refusalOf(1, confirmed(two)), null);
  terminals.finish("t1", failed);
  assert.deepEqual(await sessions.refusalOf(1, { conversation: two, isConfirmed: false }), { kind: "confirmationNeeded" });
  assert.equal(await sessions.refusalOf(1, confirmed(two)), null);
});

test("a chosen conversation that was ready opens again alone after a crash, also while its old program is still there", async (context) => {
  const { start: begin, terminals, old, commands } = await world(context);
  const sessions = await begin();
  await sessions.turnOn(1, confirmed(one));
  terminals.change("t1", { status: idle });
  await sessions.look(1);
  old.holder = { process: 70, folder: "/w" };
  terminals.finish("t1", failed);
  await sessions.look(1);
  assert.deepEqual(commands(), [["--resume", one], ["--resume", one]]);
});

test("a chosen conversation whose file disappeared is never replaced alone, and the user can begin a new one", async (context) => {
  const { start: begin, terminals, files: kept, commands } = await world(context);
  const sessions = await begin();
  await sessions.turnOn(1, confirmed(one));
  terminals.change("t1", { status: idle });
  await sessions.look(1);
  kept.clear();
  terminals.finish("t1", failed);
  await sessions.look(1);
  assert.deepEqual(sessions.stateOf(1, null), { kind: "off", reason: "conversation not opened" });
  assert.deepEqual(await sessions.turnOn(1), { kind: "conversationMissing" });
  assert.equal(terminals.opened.length, 1);
  assert.equal((await sessions.offerConversations(1)).kind, "offered");
  assert.deepEqual(await sessions.turnOn(1, confirmed(null)), { kind: "turnedOn" });
  assert.deepEqual(commands()[1], ["--session-id", "conversation-1"]);
});

test("a bot that is off, whose chosen file disappeared after a message, says that the user can choose", async (context) => {
  const { start: begin, files: kept, write } = await world(context);
  const sessions = await begin();
  await sessions.turnOn(1, confirmed(one));
  write(deliveryIn(1));
  await sessions.turnOff(1);
  assert.equal(sessions.canChoose(1), false);
  kept.clear();
  for (const _ of ["first", "after another turn off"]) {
    assert.deepEqual(await sessions.turnOn(1), { kind: "conversationMissing" });
    assert.deepEqual([sessions.stateOf(1, null), sessions.canChoose(1), (await sessions.offerConversations(1)).kind], [{ kind: "off", reason: "conversation not opened" }, true, "offered"]);
    await sessions.turnOff(1);
  }
  assert.deepEqual(await sessions.turnOn(1, confirmed(null)), { kind: "turnedOn" });
});

test("the server dies between saving the choice and opening it: the next one opens it once", async (context) => {
  const { start: begin, terminals, clock, commands } = await world(context);
  terminals.onOpen = () => new Promise<never>(() => undefined);
  void (await begin()).turnOn(1, confirmed(one));
  while (!terminals.opened.length) await new Promise((resolve) => setImmediate(resolve));
  terminals.onOpen = async (open) => open();
  const sessions = await begin();
  await sessions.look(1);
  assert.equal(terminals.live().length, 0);
  clock.now += 10_000;
  await sessions.look(1);
  await sessions.look(1);
  assert.equal(terminals.live().length, 1);
  assert.deepEqual(commands(), [["--resume", one], ["--resume", one]]);
});

test("the server dies after the terminal of the choice opened: the next one keeps it", async (context) => {
  const { start: begin, terminals } = await world(context);
  terminals.onOpen = (open) => {
    open();
    return new Promise<never>(() => undefined);
  };
  void (await begin()).turnOn(1, confirmed(one));
  while (!terminals.opened.length) await new Promise((resolve) => setImmediate(resolve));
  const sessions = await begin();
  await sessions.look(1);
  assert.deepEqual([terminals.opened.length, terminals.live().length], [1, 1]);
});

test("a folder that can't be read offers nothing and opens nothing", async (context) => {
  const { start: begin, unreadable, folder, terminals } = await world(context);
  const sessions = await begin();
  unreadable.add(join(folder, "ant"));
  assert.deepEqual(await sessions.offerConversations(1), { kind: "conversationUnreadable" });
  assert.deepEqual(await sessions.turnOn(1, confirmed(null)), { kind: "conversationUnreadable" });
  assert.deepEqual(await sessions.turnOn(1), { kind: "conversationUnreadable" });
  assert.equal(terminals.opened.length, 0);
});
