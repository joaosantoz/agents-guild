import assert from "node:assert/strict";
import test from "node:test";
import { dropOldDrafts, keptDraft } from "../web/drafts.ts";
import { quotedOf } from "../web/quote.ts";
import { createLetter, type Letter } from "../web/team/letter.ts";
import { memory } from "./memory-storage.ts";

const day = 24 * 60 * 60 * 1000;
const owner = { team: "one", kind: "bot", id: 1 } as const;
type Changes = { readonly team?: string; readonly kind?: "bot" | "room" | "thread"; readonly id?: number };
const open = (storage: Storage, changes: Changes = {}, now = 0) => {
  const kept: boolean[] = [];
  return { ...keptDraft({ ...owner, ...changes }, () => storage, () => now, (isKept) => kept.push(isKept)), kept };
};
const typed = (text: string) => ({ text, request: null });
const pictured = (id: string, wasNamed = false) => ({ ...typed(""), images: [{ id, type: "image/png", width: 10, height: 10, bytes: 90, ...(wasNamed && { wasNamed }) }] }) as const;
const refused = () => {
  throw new DOMException("refused", "SecurityError");
};
const textIn = (storage: Storage, changes: Changes = {}) => open(storage, changes).first.text;

test("a text comes back after a reload, only in its own conversation and team", () => {
  const storage = memory();
  open(storage).keep(typed("Example"));
  assert.deepEqual(open(storage).first, typed("Example"));
  for (const other of [{ id: 2 }, { id: 11 }, { kind: "room" }, { team: "two" }] as const) assert.equal(textIn(storage, other), "");
});

test("an erased text doesn't come back, and a broken one is an empty field", () => {
  const storage = memory();
  const draft = open(storage);
  draft.keep(typed("Example"));
  const key = storage.key(0) ?? assert.fail();
  draft.keep(typed(""));
  assert.equal(storage.length, 0);
  for (const broken of ["{", "null", "7", '{"text":1,"request":null,"changedAtMilliseconds":1}']) {
    storage.setItem(key, broken);
    assert.deepEqual(open(storage).first, typed(""));
  }
});

test("with two tabs the last text written comes back, and a send of one tab leaves the text of the other", () => {
  const storage = memory();
  const [first, second] = [open(storage), open(storage)];
  first.keep(typed("first"));
  second.keep(typed("second"));
  first.drop();
  assert.equal(textIn(storage), "second");
  second.drop();
  assert.equal(textIn(storage), "");
});

test("a text that another tab replaced is kept again when that tab sends its own, unless it is the text that was sent", () => {
  const storage = memory();
  const [first, second] = [open(storage), open(storage)];
  first.keep(typed("first"));
  second.keep(typed("second"));
  const key = storage.key(0) ?? assert.fail();
  const oldValue = storage.getItem(key);
  second.drop();
  first.followOtherTab({ key: "other", oldValue, newValue: null });
  first.followOtherTab({ key, oldValue, newValue: "changed" });
  second.followOtherTab({ key, oldValue: null, newValue: null });
  assert.equal(textIn(storage), "");
  first.followOtherTab({ key, oldValue, newValue: null });
  assert.equal(textIn(storage), "first");
  second.keep(typed("newer"));
  first.followOtherTab({ key, oldValue, newValue: null });
  assert.equal(textIn(storage), "newer");
  const same = storage.getItem(key)?.replace("newer", "first") ?? assert.fail();
  storage.removeItem(key);
  first.followOtherTab({ key, oldValue: same, newValue: null });
  assert.equal(textIn(storage), "");
});

test("a draft of only images that another tab replaced is kept again when that tab sends its own, unless they are the ones that were sent", () => {
  const storage = memory();
  const [first, second] = [open(storage), open(storage)];
  first.keep(pictured("x"));
  second.keep(pictured("y"));
  const key = storage.key(0) ?? assert.fail();
  const replaced = storage.getItem(key);
  second.drop();
  first.followOtherTab({ key, oldValue: replaced, newValue: null });
  assert.deepEqual(open(storage).first.images?.map(({ id }) => id), ["x"]);
  const third = open(storage);
  third.keep(pictured("x", true));
  const sent = storage.getItem(key);
  third.drop();
  first.followOtherTab({ key, oldValue: sent, newValue: null });
  assert.equal(storage.length, 0);
});

test("a full or refused storage says that the text isn't kept, and leaves no older text behind", () => {
  const storage = memory(80);
  const draft = open(storage);
  draft.keep(typed("short"));
  draft.keep(typed("long".repeat(30)));
  assert.deepEqual([draft.kept, textIn(storage)], [[true, false], ""]);
  draft.keep(typed("short"));
  assert.deepEqual([draft.kept.at(-1), textIn(storage)], [true, "short"]);

  const kept: boolean[] = [];
  const withoutStorage = keptDraft(owner, refused, () => 0, (isKept) => kept.push(isKept));
  withoutStorage.keep(typed("Example"));
  withoutStorage.keep(typed(""));
  withoutStorage.drop();
  dropOldDrafts({ team: "one", bots: [], rooms: [] }, refused, 0);
  assert.deepEqual([withoutStorage.first, kept], [typed(""), [false, true, true]]);
});

test("the text of a removed bot or room goes away, and one of another team only after 30 days without a change", () => {
  const storage = memory();
  const keep = (changes: Changes, now = 0) => open(storage, changes, now).keep(typed("Example"));
  storage.setItem("agents-guild.seen.t1 1", "4");
  storage.setItem("agents-guild.room-draft.1", "{}");
  keep({ id: 1 });
  keep({ id: 2 });
  keep({ kind: "room", id: 1 });
  keep({ kind: "room", id: 2 });
  keep({ team: "two" });
  keep({ team: "three" }, day);
  const shown = () => ([{ id: 1 }, { id: 2 }, { kind: "room", id: 1 }, { kind: "room", id: 2 }, { team: "two" }, { team: "three" }] as const).map((changes) => textIn(storage, changes) !== "");
  dropOldDrafts({ team: "one", bots: [1], rooms: null }, () => storage, 30 * day);
  assert.deepEqual(shown(), [true, false, true, true, true, true]);
  dropOldDrafts({ team: "one", bots: [1], rooms: [2] }, () => storage, 30 * day + 1);
  assert.deepEqual(shown(), [true, false, false, true, false, true]);
  assert.deepEqual([storage.getItem("agents-guild.seen.t1 1"), storage.getItem("agents-guild.room-draft.1")], ["4", null]);
});

test("the text of a thread is its own, and goes away only after 30 days without a change", () => {
  const storage = memory();
  open(storage, { kind: "thread", id: 1 }).keep(typed("Example"));
  assert.deepEqual([textIn(storage, { kind: "thread", id: 1 }), textIn(storage, { kind: "room", id: 1 })], ["Example", ""]);
  dropOldDrafts({ team: "one", bots: [], rooms: [] }, () => storage, 30 * day);
  assert.equal(textIn(storage, { kind: "thread", id: 1 }), "Example");
  dropOldDrafts({ team: "one", bots: [], rooms: [] }, () => storage, 30 * day + 1);
  assert.equal(textIn(storage, { kind: "thread", id: 1 }), "");
});

test("the text of a terminal belongs to its address and creation time, and goes away after 30 days without a change", () => {
  const storage = memory();
  const terminal = (address: string, createdAtMilliseconds: number) => keptDraft({ kind: "terminal", address, createdAtMilliseconds }, () => storage, () => 0, () => {});
  terminal("vm/t1", 1).keep(typed("Example"));
  assert.deepEqual([terminal("vm/t1", 1).first.text, terminal("vm/t1", 2).first.text, terminal("t1", 1).first.text], ["Example", "", ""]);
  dropOldDrafts({ team: "one", bots: [], rooms: [] }, () => storage, 30 * day);
  dropOldDrafts(null, () => storage, 30 * day);
  assert.equal(terminal("vm/t1", 1).first.text, "Example");
  dropOldDrafts(null, () => storage, 30 * day + 1);
  assert.equal(terminal("vm/t1", 1).first.text, "");
});

function letterIn(storage: Storage, ids: string, ...answers: readonly (Response | Error)[]) {
  const asked: unknown[] = [];
  const letters: Letter[] = [];
  const left = [...answers];
  const ask = async (_path: string, body?: unknown) => {
    asked.push(body);
    const answer = left.shift();
    if (answer instanceof Response) return answer;
    throw answer;
  };
  return { asked, letters, ...createLetter(ask, { id: 1, project: 1 }, open(storage), () => ids, (next) => letters.push(next)) };
}
const refusal = () => Response.json({ error: { code: "invalid_text", message: "Example." } }, { status: 400 });

test("a message whose answer was lost is tried again after a reload with the same identifier", async () => {
  const storage = memory();
  const before = letterIn(storage, "first", new Error("lost"));
  before.write("Example");
  assert.equal(before.first.kind, "writing");
  await before.send("Example");
  const after = letterIn(storage, "second", Response.json({ message: 1 }, { status: 201 }));
  assert.deepEqual([after.first.kind, textIn(storage)], ["unknown", "Example"]);
  await after.send("Example");
  assert.deepEqual([after.asked, after.letters.at(-1)?.kind, textIn(storage)], [before.asked, "saved", ""]);
});

test("the identifier is kept before the request leaves, for a page that closes while it waits", () => {
  const storage = memory();
  void letterIn(storage, "first", new Error("lost")).send("Example");
  assert.deepEqual(open(storage).first, { text: "Example", request: "first" });
});

test("a refused message and one edited as new stay without the identifier", async () => {
  const storage = memory();
  await letterIn(storage, "first", refusal()).send("Example");
  assert.deepEqual(open(storage).first, typed("Example"));
  const lost = letterIn(storage, "second", new Error("lost"));
  await lost.send("Example");
  lost.writeAnother();
  assert.deepEqual(open(storage).first, typed("Example"));
});

const saved = () => Response.json({ message: 1 }, { status: 201 });
const quote = { message: 7, from: "maple", text: "Which one?" };

test("the quote of a text comes back after a reload, and a broken one is left out", () => {
  const storage = memory();
  open(storage).keep({ ...typed("Example"), quote });
  assert.deepEqual(open(storage).first, { ...typed("Example"), quote });
  const key = storage.key(0) ?? assert.fail();
  for (const broken of [null, 7, { ...quote, message: "7" }, { ...quote, from: 1 }, { message: 7, from: "maple" }]) {
    storage.setItem(key, JSON.stringify({ ...typed("Example"), quote: broken, changedAtMilliseconds: 1 }));
    assert.deepEqual(open(storage).first, typed("Example"));
  }
});

test("a reply sends the number of its quote, also when it is tried again after a reload, and the next message has none", async () => {
  const storage = memory();
  const before = letterIn(storage, "first", new Error("lost"));
  before.reply("Example", quote);
  assert.deepEqual([before.quoted(), open(storage).first], [quote, { ...typed("Example"), quote }]);
  before.write("Example!");
  await before.send("Example!");
  before.reply("Example!", null);
  const after = letterIn(storage, "second", saved(), saved());
  after.reply("Example!", { ...quote, message: 8 });
  assert.deepEqual([before.quoted(), after.quoted()], [quote, quote]);
  await after.send("Example!");
  assert.deepEqual([after.asked, after.quoted()], [before.asked, null]);
  await after.send("Next");
  assert.deepEqual([before.asked, after.asked[1]].flat().map((body) => (body as { readonly quoted: number | null }).quoted), [7, null]);
});

test("a refused quote proves that nothing was saved, and can be removed", async () => {
  const storage = memory();
  const gone = Response.json({ error: { code: "quote_not_found", message: "Example." } }, { status: 404 });
  const letter = letterIn(storage, "first", new Error("lost"), gone);
  letter.reply("Example", quote);
  await letter.send("Example");
  await letter.send("Example");
  assert.deepEqual([letter.letters.at(-1)?.kind, letter.quoted()], ["refused", quote]);
  letter.reply("Example", null);
  assert.deepEqual([letter.quoted(), open(storage).first], [null, typed("Example")]);
});

test("the page shows only the start of a quote, in one line", () => {
  assert.equal(quotedOf({ ...quote, text: " one\n\n two " }).text, "one two");
  assert.equal(quotedOf({ ...quote, text: "\u{1F600}".repeat(200) }).text, "\u{1F600}".repeat(200));
  assert.equal(quotedOf({ ...quote, text: "\u{1F600}".repeat(201) }).text, `${"\u{1F600}".repeat(200)}…`);
  assert.equal(quotedOf({ ...quote, text: `a${" ".repeat(5000)}b` }).text, "a…");
});
