import assert from "node:assert/strict";
import test from "node:test";
import { type ConversationAnswer, type ConversationEntry, mostSentAsked, type SentStatesAnswer } from "../contract/conversation.ts";
import type { BotQueue, OpenDelivery } from "../contract/queue.ts";
import type { ShownQuote } from "../contract/quotes.ts";
import { createConversationModel, lastMessageAtOf, mostPartsBack, type Position, type Read } from "../web/conversation/model.ts";
import { queuesIn } from "../web/conversation/queues.ts";
import { conversationRequests, sentRequests } from "../web/conversation/requests.ts";
import { goesToLast, goesToStart, moveAfter } from "../web/conversation/scroll.ts";
import { entryOf } from "../web/conversation/target.ts";
import { emptyText, shownOf } from "../web/conversation/text.ts";
import { replyingTo } from "../web/quote.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const reply = (id: string, text = id): ConversationEntry => ({ kind: "reply", id, atMilliseconds: 0, text, cutFrom: null, message: null });
const part = (ids: readonly string[], changes: Partial<ConversationAnswer> = {}): Read => ({ kind: "done", answer: { entries: ids.map((id) => reply(id)), older: "c/o1", newer: "c/n1", hasNewer: false, startsAgain: false, ...changes } });

type Call = { readonly bot: number; readonly position: Position; readonly answer: (read: Read) => Promise<unknown> };

function world() {
  const calls: Call[] = [];
  const askedStates: { readonly bot: number; readonly messages: readonly number[]; readonly answer: (sent: SentStatesAnswer["sent"] | null) => Promise<unknown> }[] = [];
  const queues = { text: "", asked: [] as (readonly number[])[] };
  const model = createConversationModel(
    (bot, position) =>
      new Promise((resolve) => {
        calls.push({ bot, position, answer: (read) => (resolve(read), settle()) });
      }),
    (bot, messages) => new Promise((resolve) => void askedStates.push({ bot, messages, answer: (sent) => (resolve(sent), settle()) })),
    (bots) => (queues.asked.push(bots), queues.text),
    (value) => ({ value }),
  );
  const last = () => calls.at(-1) ?? assert.fail("nothing was read");
  const shown = () => model.conversation.value ?? assert.fail("no conversation");
  const ids = () => shown().entries.map(({ id }) => id);
  const opened = async (bot = 1) => {
    void model.show(bot);
    await last().answer(part(["b", "c"]));
  };
  return { model, calls, askedStates, queues, last, shown, ids, opened };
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
  assert.deepEqual([shown().problem, shown().failed], ["", "older"]);
  void model.readOlder();
  await last().answer(part(["a"], { older: null }));
  assert.deepEqual([shown().failed, ids()], [null, ["a", "b", "c"]]);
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

const from = (entry: ConversationEntry) => said(entry)?.from;
const said = (entry: ConversationEntry) => shownOf([entry], "maple", 0).find((shown) => shown.kind === "said");
const common = { id: "1", atMilliseconds: 0, text: "t", cutFrom: null };
const message = { kind: "message", ...common, delivery: 1, message: 1, quote: null, state: "finished", author: { kind: "user" } } as const;

test("each entry says where its text came from, and who sent it", () => {
  assert.deepEqual([from({ kind: "typed", ...common }), from({ kind: "reply", message: null, ...common })], ["Typed in the terminal", "maple"]);
  assert.deepEqual([from(message), from({ ...message, author: { kind: "app" } })], ["You", "The app"]);
  assert.equal(from({ kind: "room", ...common, room: 1, roomName: "launch", delivery: 1, state: "finished" }), "Room launch");
  assert.match(said({ kind: "typed", ...common, cutFrom: 90_000 })?.cut ?? "", /90,000 characters/);
  assert.equal(said({ kind: "ended", id: "3", atMilliseconds: 0, how: "complete", reason: null }), undefined);
  assert.equal(said({ kind: "ended", id: "3", atMilliseconds: 0, how: "failed", reason: "limit" })?.text, "The turn failed. limit");
});

const text = (entry: ConversationEntry) => shownOf([entry], "maple", 0, "ORC").flatMap((shown) => (shown.kind === "said" ? [shown.text] : []));

test("a Stop on the page says who stopped, and which card stopped with it", () => {
  const ended = { kind: "ended", id: "3", atMilliseconds: 0, how: "interrupted", reason: null } as const;
  assert.deepEqual([text(ended), text({ ...ended, stoppedByUser: { card: null } })], [["The turn was interrupted."], ["You stopped maple."]]);
  assert.deepEqual(text({ ...ended, stoppedByUser: { card: 1 } }), ["You stopped maple. ORC-1 stopped too, and only you start it again."]);
});

test("only an entry with the number of a message can be quoted", () => {
  const entries = [{ ...message, message: 4 }, { kind: "reply", message: 5, ...common }, { kind: "reply", message: null, ...common }, { kind: "typed", ...common }, { kind: "room", ...common, room: 1, roomName: "launch", delivery: 1, state: "finished" }] as const;
  assert.deepEqual(entries.map((entry) => said(entry)?.message), [4, 5, null, null, null]);
});

const to = (author: ShownQuote["author"]) => replyingTo({ message: 3, author, start: "Done." });

test("a message that replies keeps its quote, which says to whom", () => {
  const quote: ShownQuote = { message: 3, author: { kind: "user", name: null }, start: "Done." };
  assert.deepEqual([said(message)?.quote, said({ ...message, quote })?.quote], [null, quote]);
  assert.deepEqual([to({ kind: "bot", name: "maple" }), to({ kind: "user", name: null }), to({ kind: "app", name: null })], ["Replying to maple", "Replying to You", "Replying to The app"]);
});

test("a message says its state until it is finished", () => {
  assert.deepEqual([said(message)?.state, said({ ...message, state: "unconfirmed" })?.state, said({ kind: "typed", ...common })?.state], [null, "Not confirmed", null]);
});

const step = (id: string): ConversationEntry => ({ kind: "step", id, atMilliseconds: 0, title: id });

test("steps one after the other are one closed group", () => {
  const groups = shownOf([step("a"), step("b"), reply("r"), step("c")], "maple", 0);
  assert.deepEqual(groups.map((group) => (group.kind === "steps" ? group.titles.map(({ title }) => title) : group.id)), [["a", "b"], "r", ["c"]]);
});

test("the state of a message that isn't finished is read again, and nothing is added by that", async () => {
  const { model, calls, last, shown } = world();
  const sent = (state: "arrived" | "finished"): Read => ({ kind: "done", answer: { entries: [{ ...message, state }], older: null, newer: "c/n1", hasNewer: false, startsAgain: false } });
  void model.show(1);
  await last().answer(sent("arrived"));
  void model.poll();
  assert.equal(last().position, null);
  await last().answer({ kind: "done", answer: { entries: [{ ...message, state: "finished" }, reply("z")], older: null, newer: "c/n9", hasNewer: false, startsAgain: false } });
  assert.deepEqual(last().position, { after: "c/n1" });
  await last().answer(part([]));
  assert.deepEqual(shown().entries, [{ ...message, state: "finished" }]);
  const before = calls.length;
  void model.poll();
  assert.deepEqual([calls.length - before, last().position], [1, { after: "c/n1" }]);
});

test("a reading that says the same keeps the entries of before, also while a message isn't finished", async () => {
  const { model, last, shown, opened } = world();
  await opened();
  const settled = shown().entries;
  void model.poll();
  await last().answer(part([], { newer: "c/n2" }));
  assert.equal(shown().entries, settled);
  assert.equal(shown().newer, "c/n2");
  void model.show(2);
  const arrived: Read = { kind: "done", answer: { entries: [{ ...message, state: "arrived" }], older: null, newer: "c/n1", hasNewer: false, startsAgain: false } };
  await last().answer(structuredClone(arrived));
  const open = shown().entries;
  void model.poll();
  await last().answer(structuredClone(arrived));
  await last().answer(part([]));
  assert.equal(shown().entries, open);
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

test("a read that brought nothing moves nothing, also at the end", async () => {
  const { model, last, shown, opened } = world();
  await opened();
  const before = shown();
  void model.poll();
  await last().answer(part([]));
  assert.notEqual(shown(), before);
  assert.equal(moveAfter(before, shown(), true), "stay");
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

const answered = (...entries: readonly ConversationEntry[]): Read => ({ kind: "done", answer: { entries, older: null, newer: "c/n1", hasNewer: false, startsAgain: false } });

test("a state read again changes only the messages that weren't finished", async () => {
  const { model, last, shown } = world();
  void model.show(1);
  await last().answer(answered(reply("a"), { ...message, state: "arrived" }));
  void model.poll();
  await last().answer(answered(reply("a", "other"), { ...message, state: "finished" }));
  assert.deepEqual(shown().entries, [reply("a"), { ...message, state: "finished" }]);
});

const withState = (state: "arrived" | "interrupted") => answered({ ...message, state });

// A message that arrived, and then left the last part in a long turn.
async function withLeftMessage() {
  const seen = world();
  const { model, calls, last, shown } = seen;
  const polled = async (...reads: readonly Read[]) => {
    const before = calls.length;
    void model.poll();
    await settle();
    for (const read of reads) await last().answer(structuredClone(read));
    assert.equal(calls.length - before, reads.length);
    return calls.slice(before).map(({ position }) => position);
  };
  void model.show(1);
  await last().answer(withState("arrived"));
  const stateNow = () => shown().entries.flatMap((entry) => (entry.kind === "message" ? [entry.state] : []));
  return { ...seen, polled, stateNow };
}

test("a message that left the last part gets its end from an older part, only when the queue of the bot changes", async () => {
  const { queues, polled, stateNow } = await withLeftMessage();
  // Its parts are read once when it leaves, and then only what is new.
  await polled(part(["d"]), part(["d"]), withState("arrived"), part([]));
  assert.deepEqual(await polled(part([])), [{ after: "c/n1" }]);
  queues.text = "ended";
  const positions = await polled(part(["e"], { older: "c/2" }), part(["d"], { older: "c/1" }), withState("interrupted"), part([]));
  assert.deepEqual(positions.slice(0, 3), [null, { before: "c/2" }, { before: "c/1" }]);
  assert.deepEqual(stateNow(), ["interrupted"]);
  queues.text = "another";
  await polled(part([]));
});

test("a failed read of an older part is tried again, and a message that no part has is looked for once", async () => {
  const { queues, polled, stateNow } = await withLeftMessage();
  await polled(part(["d"]), part(["d"]), { kind: "noAnswer" }, part([]));
  await polled(part(["d"]), withState("arrived"), part([]));
  queues.text = "changed";
  await polled(part(["d"]), part(["c"], { older: null }), part([]));
  queues.text = "again";
  await polled(part([]));
  assert.deepEqual(stateNow(), ["arrived"]);
});

test("a change of the queue during the look for an older part is seen in the next one, and another bot stops it", async () => {
  const { model, last, queues, polled, stateNow } = await withLeftMessage();
  void model.poll();
  await last().answer(part(["d"]));
  await last().answer(part(["d"]));
  queues.text = "ended";
  await last().answer(withState("arrived"));
  await last().answer(part([]));
  await polled(withState("interrupted"), part([]));
  assert.deepEqual(stateNow(), ["interrupted"]);
  const other = await withLeftMessage();
  void other.model.poll();
  await other.last().answer(part(["d"]));
  const late = other.last();
  void other.model.show(2);
  await other.last().answer(part(["z"]));
  const before = other.calls.length;
  await late.answer(withState("interrupted"));
  assert.deepEqual([other.ids(), other.calls.length - before], [["z"], 0]);
});

test("a late state of one bot never shows under another, and nothing more is read for it", async () => {
  const { model, calls, last, shown } = world();
  void model.show(1);
  await last().answer(answered({ ...message, state: "arrived" }));
  void model.poll();
  const late = last();
  void model.show(2);
  await last().answer(answered({ ...message, state: "sending" }));
  const before = calls.length;
  await late.answer(answered({ ...message, state: "finished" }));
  assert.deepEqual([shown().entries, calls.length], [[{ ...message, state: "sending" }], before]);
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

const received = (id: string, delivery: number): ConversationEntry => ({ kind: "message", id, atMilliseconds: 0, text: id, cutFrom: null, author: { kind: "user" }, delivery, message: delivery, quote: null, state: "finished" });
const withEntries = (entries: readonly ConversationEntry[], older: string | null): Read => ({ kind: "done", answer: { entries, older, newer: "c/n1", hasNewer: false, startsAgain: false } });
const target = { delivery: 7, what: "answer" } as const;

const around = (ids: readonly string[], changes: Partial<ConversationAnswer> = {}): Read => part(ids, { older: "c/o5", newer: "c/n5", hasNewer: true, found: ids[1] ?? null, ...changes });
const answers = async <Value>(work: Promise<Value>, answer: () => Promise<unknown>): Promise<Value> => {
  await settle();
  await answer();
  return work;
};

test("a conversation that opens at an old message reads only its part, and never the end first", async () => {
  const { model, calls, last, ids, shown } = world();
  void model.show(1, true);
  void model.poll();
  const found = model.find({ delivery: 7, what: "message" });
  await settle();
  assert.deepEqual(calls.map(({ position }) => position), [{ around: "7", what: "message" }]);
  await last().answer(around(["l", "m", "n"]));
  assert.deepEqual([await found, ids(), shown().hasNewer, model.isAway()], [{ kind: "there", entry: "m" }, ["l", "m", "n"], true, true]);
  void model.poll();
  await settle();
  assert.equal(calls.length, 1);
});

test("an old part goes on at both sides, and at the end it's the conversation again", async () => {
  const { model, calls, last, ids, shown, opened } = world();
  await opened();
  const finding = model.find({ delivery: 7, what: "message" });
  assert.deepEqual(last().position, { after: "c/n1" });
  await last().answer(part([]));
  assert.deepEqual(ids(), ["b", "c"]);
  await last().answer(around(["l", "m"]));
  await finding;
  const before = shown();
  void model.readLater();
  void model.readLater();
  assert.deepEqual([last().position, calls.length], [{ after: "c/n5" }, 4]);
  await last().answer(part(["m", "n"], { newer: "c/n6", hasNewer: true }));
  assert.deepEqual([ids(), moveAfter(before, shown(), true), moveAfter(before, shown(), false)], [["l", "m", "n"], "stay", "stay"]);
  void model.readOlder();
  assert.deepEqual(last().position, { before: "c/o5" });
  await last().answer(part(["k"], { older: null }));
  const nearTheEnd = shown();
  void model.readLater();
  await last().answer(part(["o"], { newer: "c/n7" }));
  assert.deepEqual([ids(), moveAfter(nearTheEnd, shown(), true), model.isAway()], [["k", "l", "m", "n", "o"], "stay", false]);
  void model.poll();
  assert.deepEqual(last().position, { after: "c/n7" });
});

test("the end takes the place of an old part, and what was being read of that part is left out", async () => {
  const { model, last, ids, shown, opened } = world();
  await opened();
  const finding = model.find(target);
  await last().answer(part([]));
  await last().answer(around(["l", "m"]));
  await finding;
  void model.readLater();
  const late = last();
  const old = shown();
  const end = model.toEnd();
  assert.deepEqual([last().position, ids()], [null, ["l", "m"]]);
  await last().answer(part(["y", "z"], { newer: "c/n9" }));
  await late.answer(part(["n"], { newer: "c/n6", hasNewer: true }));
  assert.deepEqual([await end, ids(), shown().hasNewer, moveAfter(old, shown(), false), moveAfter(shown(), old, false)], ["taken", ["y", "z"], false, "end", "stay"]);
});

test("the last one asked for wins, and a new bot takes the place of all", async () => {
  const { model, calls, ids, opened } = world();
  await opened();
  const finding = model.find(target);
  await calls.at(-1)?.answer(part([]));
  const slow = calls.at(-1);
  const end = model.toEnd();
  await calls.at(-1)?.answer(part(["z"]));
  await slow?.answer(around(["l", "m"]));
  assert.deepEqual([await finding, await end, ids()], [{ kind: "replaced" }, "taken", ["z"]]);
  const again = model.find(target);
  await calls.at(-1)?.answer(part([]));
  const ofBefore = calls.at(-1);
  void model.show(2);
  await calls.at(-1)?.answer(part(["other"]));
  await ofBefore?.answer(around(["l", "m"]));
  assert.deepEqual([await again, ids()], [{ kind: "replaced" }, ["other"]]);
});

test("a part that can't be read leaves what was there, and never shows the end in its place", async () => {
  const { model, calls, last, ids, shown, opened } = world();
  void model.show(1, true);
  assert.deepEqual(await answers(model.find(target), () => last().answer({ kind: "noAnswer" })), { kind: "failed" });
  void model.poll();
  await settle();
  assert.deepEqual([calls.length, shown().isLoaded, model.isAway()], [1, false, true]);
  assert.deepEqual(await answers(model.find(target), () => last().answer(around(["l", "m"]))), { kind: "there", entry: "m" });
  void model.readLater();
  await last().answer({ kind: "refused", message: "x" });
  assert.deepEqual([shown().failed, shown().problem, ids()], ["newer", "", ["l", "m"]]);
  assert.equal(await answers(model.toEnd(), () => last().answer({ kind: "noAnswer" })), "failed");
  assert.deepEqual([ids(), shown().hasNewer], [["l", "m"], true]);
  await opened(2);
  assert.equal(shown().failed, null);
});

test("a message that the conversation doesn't have anymore leaves the end", async () => {
  const { model, last, ids, shown } = world();
  void model.show(1, true);
  assert.deepEqual(await answers(model.find(target), () => last().answer(part(["y", "z"], { found: null }))), { kind: "missing" });
  assert.deepEqual([ids(), model.isAway(), moveAfter({ ...shown(), part: 0 }, shown(), false)], [["y", "z"], false, "end"]);
});

test("what a bot sent is found by its message, and one without a delivery is looked for up to ten parts back", async () => {
  const { model, calls, last } = world();
  void model.show(1, true);
  const sent = model.find({ delivery: 7, what: "message", message: 4 });
  await settle();
  assert.deepEqual(last().position, { sent: "4" });
  await last().answer(around(["l", "m"]));
  await sent;
  const search = model.find({ delivery: null, what: "message", message: 5 });
  await settle();
  assert.deepEqual(last().position, { sent: "5" });
  await last().answer(withEntries([reply("z")], "c/o0"));
  const first = calls.length;
  for (let index = 1; index < mostPartsBack; index += 1) await last().answer(withEntries([reply(`p${index}`)], `c/o${index}`));
  await last().answer(withEntries([received("a", 5)], "c/o20"));
  assert.deepEqual([await search, calls.length - first], [{ kind: "there", entry: "a" }, mostPartsBack - 1]);
});

const old = (entries: readonly ConversationEntry[], found: string): Read => ({ kind: "done", answer: { entries, older: null, newer: "c/n5", hasNewer: true, startsAgain: false, found } });
test("the text of an answer that can go on after an old part is asked of the server", async () => {
  const { model, last } = world();
  void model.show(1, true);
  await answers(model.find({ delivery: 7, what: "message" }), () => last().answer(old([received("a", 7), reply("b")], "a")));
  assert.deepEqual(await answers(model.find(target), () => last().answer(old([reply("b"), reply("c"), received("d", 8)], "c"))), { kind: "there", entry: "c" });
  assert.deepEqual(last().position, { around: "7", what: "answer" });
});

test("the keys that go to the last message are the ones of the browser", () => {
  const press = { key: "End", shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false, target: null };
  assert.deepEqual([press, { ...press, key: "ArrowDown", metaKey: true }, { ...press, key: "ArrowDown" }, { ...press, shiftKey: true }, { ...press, key: "Home" }].map(goesToLast), [true, true, false, false, false]);
});

test("in a conversation that is open, what came since is read before another part", async () => {
  const { model, last, opened } = world();
  await opened();
  void model.show(1);
  const found = model.find(target);
  assert.deepEqual(last().position, { after: "c/n1" });
  await last().answer(withEntries([received("d", 7)], null));
  assert.deepEqual(await found, { kind: "there", entry: "d" });
  assert.deepEqual(last().position, { after: "c/n1" });
});

test("what came before can be asked for again after the start was reached", async () => {
  const { model, calls, last, opened } = world();
  await opened();
  void model.readOlder();
  void model.readOlder();
  assert.equal(calls.length, 2);
  await last().answer(part(["a"], { older: "c/o2" }));
  void model.readOlder();
  assert.deepEqual(last().position, { before: "c/o2" });
});

test("a question is at the last answer of its turn, and a message at itself", () => {
  const entries = [received("a", 7), reply("b"), { kind: "step", id: "s", atMilliseconds: 0, title: "x" } as const, reply("c"), received("d", 8), reply("e")];
  assert.deepEqual([entryOf(entries, target), entryOf(entries, { delivery: 7, what: "message" }), entryOf(entries, { delivery: 8, what: "answer" })], ["c", "a", "e"]);
  assert.deepEqual([entryOf([received("a", 7)], target), entryOf(entries, { delivery: 9, what: "answer" })], ["a", null]);
});

const at = (id: string, atMilliseconds: number): ConversationEntry => ({ ...reply(id), atMilliseconds });
const answer = (entries: readonly ConversationEntry[], changes: Partial<ConversationAnswer> = {}): Read => ({ kind: "done", answer: { entries, older: null, newer: "c/n", hasNewer: false, startsAgain: false, ...changes } });

const receiver = { bot: 2, name: "pebble", delivery: 1, reason: null } as const;
const sent = (id: string, atMilliseconds: number, state: "waiting" | "finished" = "finished", number = 1): ConversationEntry => ({ kind: "sent", id, atMilliseconds, text: id, cutFrom: null, message: number, to: [{ ...receiver, state: "finished" }, { ...receiver, delivery: 2, state }] });

test("a message that the bot sent goes to its time, also when it arrives after what came later", async () => {
  const { model, last, ids, opened } = world();
  await opened();
  void model.poll();
  await last().answer(answer([at("d", 10), sent("s", 30)]));
  void model.poll();
  await last().answer(answer([at("e", 20), sent("t", 5), at("f", 40)]));
  assert.deepEqual(ids(), ["b", "c", "t", "d", "e", "s", "f"]);
});

test("the state of what the bot sent is asked by its number only when a receiver changes, also after it left the last part", async () => {
  const { model, calls, askedStates, queues, last, shown, opened } = world();
  await opened();
  void model.poll();
  await last().answer(answer([sent("s", 1, "waiting", 7), sent("t", 2, "finished", 8), at("d", 3)]));
  const looks = async (states: SentStatesAnswer["sent"] | null) => {
    const [before, parts] = [askedStates.length, calls.length];
    void model.poll();
    if (askedStates.length > before) await askedStates.at(-1)?.answer(states);
    await settle();
    assert.deepEqual([calls.length, last().position], [parts + 1, { after: "c/n" }], "the last part isn't read again");
    await last().answer(answer([]));
    return askedStates.length - before;
  };
  const same = shown().entries;
  assert.equal(await looks(null), 1);
  assert.equal(await looks([{ message: 7, to: [{ ...receiver, state: "finished" }, { ...receiver, delivery: 2, state: "waiting" }] }]), 1, "no answer is asked again");
  assert.deepEqual([askedStates.at(-1)?.bot, askedStates.at(-1)?.messages, queues.asked.at(-1)], [1, [7], [2]]);
  assert.ok(shown().entries.every((entry, index) => entry === same[index]), "an equal state changes nothing");
  assert.equal(await looks(null), 0);
  queues.text = "changed";
  assert.equal(await looks([{ message: 7, to: [{ ...receiver, state: "finished" }] }]), 1);
  assert.deepEqual(shown().entries.map((entry, index) => entry === same[index]), [true, true, false, true, true]);
  queues.text = "again";
  assert.equal(await looks(null), 0, "all of them ended");
});

test("a cancelled one that is sent again shows its new state, also when it ended while nobody looked", async () => {
  const { model, askedStates, queues, last, shown, opened } = world();
  await opened();
  void model.poll();
  await last().answer(answer([{ kind: "sent", id: "s", atMilliseconds: 1, text: "s", cutFrom: null, message: 7, to: [{ ...receiver, state: "cancelled" }] }]));
  const looks = async (now: "cancelled" | "waiting" | "finished", during = () => {}) => {
    const before = askedStates.length;
    void model.poll();
    during();
    if (askedStates.length > before) await askedStates.at(-1)?.answer([{ message: 7, to: [{ ...receiver, state: now }] }]);
    await settle();
    await last().answer(answer([]));
    return [askedStates.length - before, ...shown().entries.flatMap((entry) => (entry.kind === "sent" ? entry.to.map((one) => one.state) : []))];
  };
  assert.deepEqual(await looks("cancelled"), [1, "cancelled"]);
  assert.deepEqual(await looks("cancelled"), [0, "cancelled"], "without a change it isn't asked again");
  queues.text = "sent again";
  assert.deepEqual(await looks("waiting"), [1, "waiting"]);
  queues.text = "cancelled again";
  assert.deepEqual(await looks("cancelled", model.lookAgain), [1, "cancelled"]);
  assert.deepEqual(await looks("cancelled"), [1, "cancelled"], "what was read before the return isn't enough");
  model.lookAgain();
  assert.deepEqual(await looks("finished"), [1, "finished"], "the queue is the same, and the message ended");
});

test("many states are asked in parts, and a late one never shows under another bot", async () => {
  const { model, askedStates, last, shown, opened } = world();
  await opened();
  void model.poll();
  await last().answer(answer(Array.from({ length: mostSentAsked + 1 }, (_, index) => sent(`s${index}`, index, "waiting", index + 1))));
  void model.poll();
  await askedStates[0]?.answer([]);
  assert.deepEqual(askedStates.map(({ messages }) => [messages.length, messages[0]]), [[mostSentAsked, 1], [1, mostSentAsked + 1]]);
  void model.show(2);
  await last().answer(answer([sent("s", 1, "waiting", 1)]));
  await askedStates[1]?.answer([{ message: 1, to: [] }]);
  assert.deepEqual(shown().entries, [sent("s", 1, "waiting", 1)]);
  void model.poll();
  assert.equal(askedStates.at(-1)?.bot, 2);
});

const queueOf = (bot: number, waiting: number, ...states: readonly OpenDelivery["state"][]): BotQueue => ({ bot, waiting, box: null, stoppedByFailures: null, deliveries: states.map((state, id) => ({ id, message: id, author: { kind: "user" }, roomName: null, text: "", createdAtMilliseconds: 1, state, waitsBecause: null, reason: null, tries: 0, nextTryAtMilliseconds: null, waysOut: [] })) });
const queuesText = (...bots: readonly BotQueue[]) => queuesIn({ bots }, [2]);

test("the queues of the receivers change with each state, and other bots change nothing", () => {
  const first = queuesText(queueOf(2, 1, "waiting"));
  assert.equal(queuesText(queueOf(2, 1, "waiting"), queueOf(3, 1, "waiting")), first);
  assert.equal(new Set([first, queuesText(queueOf(2, 1, "arrived")), queuesText(queueOf(2, 2, "waiting")), queuesText(queueOf(2, 0))]).size, 4);
});

test("the line of an answered permission stays after a message between bots, a step and the end of a turn", () => {
  const ended = { kind: "ended", id: "e", atMilliseconds: 9, how: "complete", reason: null } as const;
  assert.equal(lastMessageAtOf([at("a", 3), { kind: "step", id: "x", atMilliseconds: 5, title: "Bash" }, sent("s", 7), ended]), 3);
  assert.equal(lastMessageAtOf([sent("s", 7)]), 0);
});

test("the states are asked in one address, and a refusal or no answer changes nothing", async () => {
  const paths: string[] = [];
  const done = [{ ...receiver, state: "finished" }];
  const read = (response: () => Response) => sentRequests(async (path) => (paths.push(path), response()))(3, [7, 8]);
  assert.deepEqual(await read(() => new Response(JSON.stringify({ sent: [{ message: 7, to: done }] }))), [{ message: 7, to: done }]);
  assert.deepEqual([await read(() => new Response("{}", { status: 503 })), await read(() => assert.fail())], [null, null]);
  assert.equal(paths[0], "/api/team/bots/3/sent?messages=7,8");
});

test("only a plain Home, or the arrow with Command, goes to the beginning, and never from a field", () => {
  const press = { key: "Home", shiftKey: false, altKey: false, ctrlKey: false, metaKey: false, defaultPrevented: false, target: { closest: () => null } };
  assert.deepEqual([press, { ...press, ctrlKey: true }, { ...press, key: "ArrowUp", metaKey: true }].map(goesToStart), [true, true, true]);
  const others = [{ shiftKey: true }, { altKey: true }, { metaKey: true }, { defaultPrevented: true }, { key: "ArrowUp" }, { key: "End" }, { target: { closest: () => ({}) } }];
  assert.deepEqual(others.map((change) => goesToStart({ ...press, ...change })), others.map(() => false));
});

test("after an old part is read to its end, what is new comes by itself again", async () => {
  const { model, calls, last, ids, opened } = world();
  await opened();
  const finding = model.find({ delivery: 7, what: "message" });
  await last().answer(part([], { newer: "c/n1" }));
  await last().answer(around(["l", "m"]));
  await finding;
  const before = calls.length;
  await model.poll();
  await model.poll();
  assert.equal(calls.length, before);
  const later = model.readLater();
  await last().answer(part(["n"], { newer: "c/n6" }));
  await later;
  void model.poll();
  assert.deepEqual(last().position, { after: "c/n6" });
  await last().answer(part(["o"], { newer: "c/n7" }));
  assert.deepEqual(ids(), ["l", "m", "n", "o"]);
});

test("the end that is chosen while a message is looked for wins, before the part of the message was asked for", async () => {
  const { model, calls, last, ids, opened } = world();
  await opened();
  const finding = model.find({ delivery: 7, what: "message" });
  const [, ofPoll] = calls;
  assert.equal(model.isAway(), true);
  const end = model.toEnd();
  await last().answer(part(["y", "z"]));
  assert.equal(await end, "taken");
  await ofPoll?.answer(part([]));
  assert.deepEqual([await finding, calls.length, ids(), model.isAway()], [{ kind: "replaced" }, 3, ["y", "z"], false]);
});

test("a message that is already in the part cancels the end that was asked for", async () => {
  const { model, last, ids, opened } = world();
  await opened();
  const first = model.find({ delivery: 7, what: "message" });
  await last().answer(part([]));
  await last().answer(old([received("a", 7), reply("b"), received("c", 8), reply("d")], "a"));
  await first;
  const end = model.toEnd();
  const ofEnd = last();
  assert.deepEqual(await model.find({ delivery: 7, what: "message" }), { kind: "there", entry: "a" });
  await ofEnd.answer(part(["y", "z"]));
  assert.deepEqual([await end, ids()], ["replaced", ["a", "b", "c", "d"]]);
});

test("a later part of a conversation that was replaced meanwhile doesn't enter the new one", async () => {
  const { model, last, ids, opened } = world();
  await opened();
  const finding = model.find({ delivery: 7, what: "message" });
  await last().answer(part([]));
  await last().answer(around(["l", "m"]));
  await finding;
  void model.readLater();
  const ofLater = last();
  void model.readOlder();
  await last().answer(part(["new"], { startsAgain: true, newer: "d/n1" }));
  await ofLater.answer(part(["n"], { newer: "c/n6" }));
  assert.deepEqual(ids(), ["new"]);
});
