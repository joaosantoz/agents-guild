import assert from "node:assert/strict";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createDevinConversations } from "../server/adapters/devin/conversations.ts";
import { readDatabase } from "../server/adapters/devin/database.ts";
import type { Entry } from "../server/core/ports/conversations.ts";
import { turnOf } from "../server/core/team/turn.ts";
import { type DevinNode, devinPath, openDevin } from "./fakes/devin-database.ts";

const since = Date.parse("2026-01-01T00:00:00.000Z");
const second = since / 1000;
const header = (mark: string) => `<guild id="${mark}" from="user">\nhello\n</guild>`;
const user = (content: unknown, typed = true) => ({ role: "user", content, metadata: { is_user_input: typed } });
const assistant = (content: string, ...calls: readonly string[]) => ({ role: "assistant", content, ...(calls.length ? { tool_calls: calls.map((id) => ({ id, function: { name: "run" } })) } : {}) });
const nodesOf = (...messages: readonly (object | string)[]): readonly DevinNode[] => messages.map((message, index) => ({ id: index + 1, parent: index || null, message, at: second + index }));
const short = (entries: readonly Entry[]) => entries.map((entry) => {
  if (entry.kind === "received" || entry.kind === "reply") return `${entry.kind} ${entry.text}`;
  return entry.kind === "step" ? `step ${entry.title}` : `ended ${entry.how}`;
});

function world(context: TestContext, nodes: readonly DevinNode[], tip: number | null = null, options = {}) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "agents-guild-")));
  context.after(() => rmSync(home, { recursive: true, force: true }));
  const folder = `${home}/work`;
  mkdirSync(folder);
  const devin = openDevin(home, options);
  context.after(() => devin.database.isOpen && devin.database.close());
  devin.session({ id: "one", folder, changedAt: second + 10, tip });
  nodes.forEach((node) => devin.node("one", node));
  const conversations = createDevinConversations(home);
  const read = (position: string | null = null) => conversations.read(folder, "one", position);
  return { home, folder, devin, conversations, read };
}

test("Devin: a conversation gives its entries in order, with their times, and a turn ends without tool calls", async (context) => {
  const { devin, read } = world(context, nodesOf({ role: "system", content: "rules" }, user(header("one")), assistant("Looking", "a", "b"), { role: "tool", content: "output" }, assistant("Hello"), user(header("two")), assistant("", "c")));
  devin.call("one", "a", "Read a file");
  const { entries, position, startsAgain, hasMore } = await read();
  assert.deepEqual(short(entries), [`received ${header("one")}`, "reply Looking", "step Read a file", "step run", "reply Hello", "ended complete", `received ${header("two")}`, "step run"]);
  assert.deepEqual(entries.map(({ atMilliseconds }) => (atMilliseconds - since) / 1000), [1, 2, 2, 2, 4, 4, 5, 6]);
  assert.equal(new Set(entries.map(({ id }) => id)).size, entries.length);
  assert.deepEqual([position, startsAgain, hasMore], ["after:7", false, false]);
  assert.deepEqual([turnOf(entries, "one"), turnOf(entries, "two")], [{ kind: "finished", answer: "Hello" }, { kind: "open" }]);
});

test("Devin: a reading goes on from its position, also from an empty conversation", async (context) => {
  const { devin, read } = world(context, []);
  const empty = await read();
  assert.deepEqual([empty.entries, empty.position], [[], "start"]);
  const [first, answer] = nodesOf(user("one"), assistant("Hello"));
  devin.node("one", first ?? assert.fail());
  const next = await read(empty.position);
  assert.deepEqual([short(next.entries), next.startsAgain], [["received one"], false]);
  devin.node("one", answer ?? assert.fail());
  const last = await read(next.position);
  assert.deepEqual([short(last.entries), last.startsAgain], [["reply Hello", "ended complete"], false]);
  assert.deepEqual([(await read(last.position)).entries, (await read(last.position)).position], [[], last.position]);
});

test("Devin: a summarized conversation comes in order, each message once, and the mark is still found", async (context) => {
  const older = nodesOf(user(header("one")), assistant("Hello"));
  const { devin, conversations, folder, read } = world(context, older, 2);
  const { position } = await read();
  devin.node("one", { id: 3, parent: null, message: user(`Summary: ${header("three")}`), at: second + 3, summarizedFrom: 2 });
  devin.node("one", { id: 4, parent: 3, message: user(header("two")), at: second + 4 });
  devin.session({ id: "one", folder, changedAt: second + 10, tip: 4 });
  assert.deepEqual(short((await read()).entries), [`received ${header("one")}`, "reply Hello", "ended complete", `received ${header("two")}`]);
  const next = await read(position);
  assert.deepEqual([short(next.entries), next.startsAgain], [[`received ${header("two")}`], false]);
  assert.deepEqual([await conversations.find(folder, "one", since), await conversations.find(folder, "two", since)], [{ conversation: "one", position: "start", arrivedAtMilliseconds: since }, { conversation: "one", position: "after:3", arrivedAtMilliseconds: since + 4000 }]);
  assert.equal(await conversations.find(folder, "three", since), null);
});

test("Devin: a branch that was left behind doesn't appear, and a position in it starts again", async (context) => {
  const nodes: readonly DevinNode[] = [...nodesOf(user("one"), assistant("Hello"), user(header("left")), assistant("Left")), { id: 5, parent: 2, message: user(header("kept")), at: second + 5 }];
  const { devin, conversations, folder, read } = world(context, nodes, 4);
  const { position } = await read();
  devin.session({ id: "one", folder, changedAt: second + 10, tip: 5 });
  const { entries, startsAgain } = await read(position);
  assert.deepEqual([short(entries), startsAgain], [["received one", "reply Hello", "ended complete", `received ${header("kept")}`], true]);
  assert.equal(await conversations.find(folder, "left", since), null);
  assert.equal((await conversations.find(folder, "kept", since))?.position, "after:2");
});

test("Devin: only what the user typed, in a conversation of that folder that isn't hidden, is a proof", async (context) => {
  const { devin, conversations, folder } = world(context, nodesOf(user(header("one"), false), { role: "system", content: header("one") }));
  devin.node("other", { id: 1, parent: null, message: user(header("one")), at: second });
  devin.session({ id: "other", folder: `${folder}/other`, changedAt: second + 20 });
  assert.equal(await conversations.find(folder, "one", since), null);
  await assert.rejects(conversations.read(folder, "other", null), /isn't in the database/);
  devin.session({ id: "other", folder, changedAt: second + 20, isHidden: true });
  assert.equal(await conversations.find(folder, "one", since), null);
  devin.session({ id: "other", folder, changedAt: (second + 20) * 1000 });
  assert.equal((await conversations.find(folder, "one", since + 20_500))?.conversation, "other");
  assert.equal(await conversations.find(folder, "one", since + 21_000), null);
});

test("Devin: a circle or a missing message is an error, never an empty conversation", async (context) => {
  const cases: readonly (readonly [readonly DevinNode[], number | null, RegExp])[] = [
    [nodesOf(user("one"), user("two")).map((node) => ({ ...node, parent: node.id === 1 ? 2 : 1 })), null, /circle/],
    [[{ id: 2, parent: 1, message: user(header("one")), at: second }], null, /missing/],
    [nodesOf(user("one")), 9, /missing/],
  ];
  for (const [nodes, tip, problem] of cases) {
    const { conversations, folder, read } = world(context, nodes, tip);
    await assert.rejects(read(), problem);
    await assert.rejects(conversations.find(folder, "one", since), problem);
  }
});

test("Devin: a database with another format is an error, and a message that can't be understood is left out", async (context) => {
  const { devin, read, conversations, folder } = world(context, nodesOf("not JSON", "null", "[]", user(["parts"]), user("one")));
  assert.deepEqual(short((await read()).entries), ["received one"]);
  devin.database.exec("update message_nodes set created_at = 'today'");
  await assert.rejects(read(), /format/);
  devin.database.exec("alter table message_nodes rename column parent_node_id to parent");
  await assert.rejects(read(), /parent_node_id/);
  await assert.rejects(conversations.find(folder, "one", since), /parent_node_id/);
});

test("Devin: without a database there are no conversations, and one that can't be read is an error", async (context) => {
  const { devin, home, folder, read, conversations } = world(context, nodesOf(user(header("one"))));
  await assert.rejects(read("5"), /position/);
  devin.database.close();
  const other = createDevinConversations(`${home}/other`);
  assert.equal(await other.find(folder, "one", since), null);
  assert.deepEqual([await other.exists(folder, "one"), await conversations.exists(folder, "one"), await conversations.exists(folder, "two"), await conversations.exists(home, "one")], [false, true, false, false]);
  await assert.rejects(other.read(folder, "one", null), { code: "ENOENT" });
  assert.equal(existsSync(`${home}/other`), false);
  if (process.getuid?.() === 0) return;
  chmodSync(devinPath(home), 0);
  await assert.rejects(conversations.find(folder, "one", since), { code: "EACCES" });
  await assert.rejects(conversations.exists(folder, "one"), { code: "EACCES" });
});

test("Devin: a busy database is an error after a short wait", async (context) => {
  const { devin, read } = world(context, nodesOf(user("one")));
  devin.database.exec("pragma journal_mode = delete; begin exclusive");
  const started = Date.now();
  await assert.rejects(read(), /locked/);
  assert.ok(Date.now() - started < 2000);
});

const bytes = (place: string) => [place, `${place}-wal`].map((file) => (existsSync(file) ? readFileSync(file) : Buffer.alloc(0)));

test("Devin: a reading changes no byte of the database or of its -wal, with Devin open, killed or closed", async (context) => {
  const { devin, home, folder, read, conversations } = world(context, nodesOf(user(header("one"))));
  const path = devinPath(home);
  const open = bytes(path);
  assert.ok((open[1]?.length ?? 0) > 0);
  await read();
  await conversations.find(folder, "one", since);
  assert.deepEqual(bytes(path), open);
  mkdirSync(`${home}/killed/.local/share/devin/cli`, { recursive: true });
  ["", "-wal"].forEach((ending) => cpSync(`${path}${ending}`, `${devinPath(`${home}/killed`)}${ending}`));
  assert.equal((await createDevinConversations(`${home}/killed`).read(folder, "one", null)).entries.length, 1);
  assert.deepEqual(bytes(devinPath(`${home}/killed`)), open);
  devin.database.close();
  const closed = bytes(path);
  await read();
  assert.deepEqual(bytes(path), closed);
});

test("Devin: a reading sees one moment of the database, and doesn't hold it after its end", async (context) => {
  const { devin, home, folder, read } = world(context, nodesOf(user("before")));
  const texts = await readDatabase(devinPath(home), async (snapshot) => {
    const [session = assert.fail()] = snapshot.sessions([folder]);
    devin.node("one", { id: 2, parent: 1, message: user("late"), at: second });
    devin.database.exec("update message_nodes set chat_message = json_set(chat_message, '$.content', 'after') where node_id = 1");
    return (await snapshot.chain(session)).map((node) => snapshot.message(node)?.text);
  });
  assert.deepEqual(texts, ["before"]);
  assert.deepEqual(short((await read()).entries), ["received after", "received late"]);
  assert.deepEqual({ ...devin.database.prepare("pragma wal_checkpoint(truncate)").get() }, { busy: 0, log: 0, checkpointed: 0 });
});

test("Devin: a reading stops at 64 MB of outputs of tools, also after one that is longer, and the next one goes on", async (context) => {
  const limit = 64 * 1024 * 1024;
  const { devin, read } = world(context, nodesOf(...[limit / 2, limit / 2, limit + 1].map((size) => ({ role: "tool", content: "output", bytes: size })), user("last")));
  devin.fillOnRead();
  const first = await read();
  assert.deepEqual([first.entries, first.position, first.hasMore], [[], "after:2", true]);
  const next = await read(first.position);
  assert.deepEqual([next.entries, next.position, next.hasMore], [[], "after:3", true]);
  const last = await read(next.position);
  assert.deepEqual([short(last.entries), last.hasMore], [["received last"], false]);
});

test("Devin: without an index, a long conversation is read in the same time", async (context) => {
  const { conversations, folder, read, devin } = world(context, [], null, { isIndexed: false });
  devin.database.exec("begin");
  nodesOf(user(header("one")), ...Array.from({ length: 20_000 }, () => ({ role: "tool", content: "output" }))).forEach((node) => devin.node("one", node));
  devin.database.exec("commit");
  const started = Date.now();
  assert.equal((await conversations.find(folder, "one", since))?.position, "start");
  assert.equal((await read()).entries.length, 1);
  assert.ok(Date.now() - started < 3000);
});
