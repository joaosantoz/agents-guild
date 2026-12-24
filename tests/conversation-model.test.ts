import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationAnswer, ConversationEntry } from "../contract/conversation.ts";
import { createConversationModel, type Position, type Read } from "../web/conversation/model.ts";
import { conversationRequests } from "../web/conversation/requests.ts";
import { moveAfter } from "../web/conversation/scroll.ts";
import { emptyText, shownOf } from "../web/conversation/text.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const reply = (id: string): ConversationEntry => ({ kind: "reply", id, atMilliseconds: 0, text: id, cutFrom: null });
const part = (ids: readonly string[], changes: Partial<ConversationAnswer> = {}): Read => ({ kind: "done", answer: { entries: ids.map(reply), older: "c/o1", newer: "c/n1", hasNewer: false, startsAgain: false, ...changes } });

type Call = { readonly bot: number; readonly position: Position; readonly answer: (read: Read) => Promise<unknown> };

function world() {
  const calls: Call[] = [];
  const model = createConversationModel(
    (bot, position) =>
      new Promise((resolve) => {
        calls.push({ bot, position, answer: (read) => (resolve(read), settle()) });
      }),
    (value) => ({ value }),
  );
  const last = () => calls.at(-1) ?? assert.fail("nothing was read");
  const shown = () => model.conversation.value ?? assert.fail("no conversation");
  const ids = () => shown().entries.map(({ id }) => id);
  const opened = async (bot = 1) => {
    void model.show(bot);
    await last().answer(part(["b", "c"]));
  };
  return { model, calls, last, shown, ids, opened };
}

test("the last part comes first, then what was written since, and what came before", async () => {
  const { model, calls, last, ids, shown, opened } = world();
  await opened();
  assert.deepEqual([calls.map(({ position }) => position), ids()], [[null], ["b", "c"]]);
  void model.poll();
  assert.deepEqual(last().position, { after: "c/n1" });
  await last().answer(part(["c", "d"], { newer: "c/n2", older: "c/ignored", hasNewer: true }));
  assert.deepEqual(last().position, { after: "c/n2" });
  await last().answer(part(["e"], { newer: "c/n3" }));
  void model.readOlder();
  assert.deepEqual(last().position, { before: "c/o1" });
  await last().answer(part(["a", "b"], { older: null, newer: "c/ignored" }));
  assert.deepEqual([ids(), shown().older, shown().newer], [["a", "b", "c", "d", "e"], null, "c/n3"]);
  void model.readOlder();
  assert.equal(calls.length, 4);
});

test("one read at a time in each direction", async () => {
  const { model, calls, opened } = world();
  await opened();
  void model.poll();
  void model.poll();
  void model.readOlder();
  void model.readOlder();
  assert.equal(calls.length, 3);
});

test("a late answer of one bot never shows under another, also after coming back to it", async () => {
  const { model, last, ids, shown, opened } = world();
  await opened();
  void model.poll();
  const lateNewer = last();
  void model.readOlder();
  const lateOlder = last();
  void model.show(2);
  const second = last();
  void model.show(1);
  await lateNewer.answer(part(["late newer"]));
  await lateOlder.answer(part(["late older"]));
  await second.answer(part(["of two"]));
  assert.deepEqual([shown().bot, ids(), shown().isLoaded], [1, [], false]);
  await last().answer(part(["again"]));
  void model.poll();
  assert.deepEqual([ids(), last().position], [["again"], { after: "c/n1" }]);
});

test("a replaced or cut file replaces what is shown, and says so", async () => {
  const { model, last, ids, shown, opened } = world();
  await opened();
  void model.readOlder();
  const older = last();
  void model.poll();
  await last().answer(part(["x"], { startsAgain: true, newer: "d/n", older: null }));
  await older.answer(part(["a"]));
  assert.deepEqual([ids(), shown().startedAgain, shown().older], [["x"], true, null]);
  void model.poll();
  await last().answer(part(["y"]));
  assert.deepEqual([ids(), shown().startedAgain], [["x", "y"], true]);
});

test("a failed read is said, keeps the text, and goes away when the next one works", async () => {
  const { model, last, ids, shown, opened } = world();
  await opened();
  void model.poll();
  await last().answer({ kind: "noAnswer" });
  assert.match(shown().problem, /didn't answer/);
  assert.deepEqual(ids(), ["b", "c"]);
  void model.poll();
  await last().answer(part([]));
  assert.equal(shown().problem, "");
  void model.readOlder();
  await last().answer({ kind: "refused", message: "can't be read" });
  assert.equal(shown().problem, "can't be read");
});

test("a bot without a conversation is asked again from the start", async () => {
  const { model, last, shown, ids } = world();
  void model.show(1);
  assert.equal(emptyText(shown()), "Reading the conversation…");
  await last().answer(part([], { older: null, newer: null }));
  assert.equal(emptyText(shown()), "This bot has no conversation to show.");
  void model.poll();
  assert.equal(last().position, null);
  await last().answer(part([], { older: null }));
  assert.equal(emptyText(shown()), "The conversation is empty.");
  void model.poll();
  await last().answer(part(["a"]));
  assert.deepEqual([emptyText(shown()), ids()], [null, ["a"]]);
});

const from = (entry: ConversationEntry) => shownOf(entry, "ana")?.from;

test("each entry says where its text came from", () => {
  const common = { id: "1", atMilliseconds: 0, text: "t", cutFrom: null };
  assert.deepEqual([from({ kind: "typed", ...common }), from({ kind: "reply", ...common })], ["Typed in the terminal", "ana"]);
  assert.match(shownOf({ kind: "typed", ...common, cutFrom: 90_000 }, "ana")?.cut ?? "", /90,000 characters/);
  assert.equal(shownOf({ kind: "step", id: "2", atMilliseconds: 0, title: "s" }, "ana"), null);
  assert.equal(shownOf({ kind: "ended", id: "3", atMilliseconds: 0, how: "complete", reason: null }, "ana"), null);
  assert.equal(shownOf({ kind: "ended", id: "3", atMilliseconds: 0, how: "failed", reason: "limit" }, "ana")?.text, "The turn failed. limit");
});

test("another bot or a replaced file goes to the end, only in the answer that brought it", async () => {
  const { model, last, shown, opened } = world();
  await opened();
  const first = shown();
  assert.equal(moveAfter(null, first, false), "end");
  void model.poll();
  await last().answer(part(["new file"], { startsAgain: true, newer: "d/n1" }));
  const replaced = shown();
  assert.equal(moveAfter(first, replaced, false), "end");
  void model.poll();
  await last().answer(part([], { newer: "d/n1" }));
  assert.equal(moveAfter(replaced, shown(), false), "stay");
  void model.readOlder();
  const before = shown();
  await last().answer(part(["older"]));
  assert.equal(moveAfter(before, shown(), false), "keepLine");
  void model.poll();
  const again = shown();
  await last().answer(part(["third file"], { startsAgain: true, newer: "e/n1" }));
  assert.equal(moveAfter(again, shown(), false), "end");
});

test("new text is offered above the end and followed at the end, and a hidden entry is no new text", async () => {
  const { model, last, shown, opened } = world();
  await opened();
  const added = async (entry: ConversationEntry) => {
    const before = shown();
    void model.poll();
    await last().answer({ kind: "done", answer: { entries: [entry], older: null, newer: "c/n1", hasNewer: false, startsAgain: false } });
    return [moveAfter(before, shown(), false), moveAfter(before, shown(), true)];
  };
  assert.deepEqual(await added({ kind: "step", id: "s", atMilliseconds: 0, title: "look" }), ["stay", "end"]);
  assert.deepEqual(await added({ kind: "ended", id: "e", atMilliseconds: 0, how: "complete", reason: null }), ["stay", "end"]);
  assert.deepEqual(await added(reply("d")), ["offer", "end"]);
});

test("a late older part of one bot never shows under another that is at the same place", async () => {
  const { model, last, ids, opened } = world();
  await opened();
  void model.readOlder();
  const late = last();
  await opened(2);
  await late.answer(part(["of one"]));
  assert.deepEqual(ids(), ["b", "c"]);
});

test("an older read that finds another file replaces the text, and the newer read of the old file is dropped", async () => {
  const { model, last, ids, shown, opened } = world();
  await opened();
  void model.poll();
  const newer = last();
  void model.readOlder();
  await last().answer(part(["new file"], { startsAgain: true, newer: "d/n1" }));
  await newer.answer(part(["old file"]));
  assert.deepEqual([ids(), shown().startedAgain, shown().newer], [["new file"], true, "d/n1"]);
});

test("choosing the bot that is shown reads nothing, and another bot goes to the end", async () => {
  const { model, calls, shown, opened } = world();
  await opened();
  const first = shown();
  void model.show(1);
  assert.deepEqual([calls.length, shown()], [1, first]);
  await opened(2);
  assert.equal(moveAfter(first, shown(), false), "end");
});

test("at most four parts are read in a row", async () => {
  const { model, calls, last, opened } = world();
  await opened();
  void model.poll();
  for (const place of [2, 3, 4, 5]) await last().answer(part([`p${place}`], { newer: `c/n${place}`, hasNewer: true }));
  assert.equal(calls.length, 5);
});

test("the position goes in the address, and an answer is read by its kind", async () => {
  const paths: string[] = [];
  const read = conversationRequests(async (path) => {
    paths.push(path);
    return new Response(JSON.stringify({ error: { code: "x", message: "m" } }), { status: 503 });
  });
  assert.deepEqual(await read(3, { before: "c/1:a&b" }), { kind: "refused", message: "m" });
  await read(3, null);
  assert.deepEqual(paths, ["/api/team/bots/3/conversation?before=c%2F1%3Aa%26b", "/api/team/bots/3/conversation"]);
});
