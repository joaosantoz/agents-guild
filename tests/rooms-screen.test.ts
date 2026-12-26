import assert from "node:assert/strict";
import test from "node:test";
import type { RoomCallView, RoomMessagesAnswer, RoomMessageView, RoomTurnView } from "../contract/rooms.ts";
import { keptDraft } from "../web/drafts.ts";
import { createRoomDraft, type Draft } from "../web/rooms/draft.ts";
import { createRoomModel, type Place, type Read, readFrom } from "../web/rooms/model.ts";
import { roomRequests } from "../web/rooms/requests.ts";
import { moveAfter } from "../web/rooms/scroll.ts";
import { isNew, see, seeShown } from "../web/rooms/seen.ts";
import { alreadyCalledText, authorName, callLine, callsText, notFoundText, removeText, roomNotice, turnLine } from "../web/rooms/text.ts";
import { memory } from "./memory-storage.ts";

const settle = () => new Promise((resolve) => setImmediate(resolve));
const call = (state: RoomCallView["state"], changes: Partial<RoomCallView> = {}): RoomCallView => ({ bot: 1, name: "maple", kind: "call", delivery: 7, state, reason: null, detail: null, ...changes });
const message = (id: number, ...calls: readonly RoomCallView[]): RoomMessageView => ({ id, atMilliseconds: 0, author: { kind: "user", name: null }, text: `m${id}`, quote: null, isContinuation: false, isLastContinuation: false, calls, leftWork: [], thread: null });
const part = (messages: readonly RoomMessageView[], hasMore = false): Read => ({ kind: "done", answer: { messages, hasMore } });

type Asked = { readonly room: number; readonly place: Place; readonly answer: (read: Read) => Promise<unknown> };

function world() {
  const asked: Asked[] = [];
  const model = createRoomModel(
    (room, place) =>
      new Promise((resolve) => {
        asked.push({ room, place, answer: (read) => (resolve(read), settle()) });
      }),
    (value) => ({ value }),
  );
  const last = () => asked.at(-1) ?? assert.fail("nothing was read");
  const history = () => model.history.value ?? assert.fail("no room");
  const ids = () => history().messages.map(({ id }) => id);
  const opened = async (messages: readonly RoomMessageView[] = [message(5), message(6)], hasMore = true, room = 1) => {
    void model.show(room);
    await last().answer(part(messages, hasMore));
  };
  return { model, asked, last, history, ids, opened };
}

test("the newest part comes first, then what came after it, and what came before", async () => {
  const { model, asked, last, ids, history, opened } = world();
  await opened();
  assert.deepEqual([asked.map(({ place }) => place), ids()], [[null], [5, 6]]);
  void model.refresh([]);
  assert.deepEqual(last().place, { after: 6 });
  await last().answer(part([message(7)], true));
  assert.deepEqual(last().place, { after: 7 });
  await last().answer(part([message(8)]));
  void model.readOlder();
  void model.readOlder();
  assert.deepEqual(last().place, { before: 5 });
  await last().answer(part([message(3), message(4)]));
  assert.deepEqual([ids(), history().hasOlder], [[3, 4, 5, 6, 7, 8], false]);
  void model.readOlder();
  assert.equal(asked.length, 4);
});

test("messages whose calls can still change are read again", async () => {
  const messages = [message(2, call("finished")), message(5, call("arrived")), message(6)];
  assert.equal(readFrom(messages, []), 4);
  assert.equal(readFrom(messages, [{ message: 2 }]), 1);
  assert.equal(readFrom([message(2, call("failed")), message(6)], []), 6);
  assert.equal(readFrom([], []), 0);
  const { model, last, history, opened } = world();
  await opened([message(5, call("waiting")), message(6)]);
  void model.refresh([]);
  await last().answer(part([message(5, call("finished")), message(6)]));
  assert.deepEqual(history().messages.map(({ calls }) => calls.map(({ state }) => state)), [["finished"], []]);
});

test("a new reply in a thread reads every shown message again, also in the middle of the room", async () => {
  const { model, asked, last, ids, history, opened } = world();
  await opened([message(5), message(6), message(7)]);
  void model.refresh([], true);
  assert.deepEqual(last().place, { after: 4 });
  await last().answer({ kind: "refused", message: "later" });
  void model.refresh([]);
  assert.deepEqual(last().place, { after: 4 });
  const thread = { messages: 1, lastMessage: 8, lastAtMilliseconds: 0 };
  await last().answer(part([{ ...message(5), thread }, message(6)], true));
  assert.deepEqual(last().place, { after: 6 });
  await last().answer(part([message(7)]));
  assert.deepEqual([ids(), history().messages[0]?.thread], [[5, 6, 7], thread]);
  void model.refresh([]);
  assert.deepEqual(last().place, { after: 7 });
  await last().answer(part([]));
  const found = model.find(1, 2);
  await Promise.all(asked.slice(-2).map(({ place, answer }) => answer(place && "after" in place ? part([message(2), message(3)], true) : part([]))));
  assert.equal(await found, "shown");
  void model.refresh([], true);
  assert.deepEqual(last().place, { after: 1 });
  await last().answer(part([message(2)], true));
  assert.deepEqual(last().place, { after: 2 });
  await last().answer(part([message(3), message(4)]));
  assert.deepEqual(ids(), [2, 3]);
});

test("a change that arrives during a read is read after it", async () => {
  const { model, asked, last, ids, opened } = world();
  await opened();
  void model.refresh([]);
  void model.refresh([]);
  void model.refresh([]);
  assert.equal(asked.length, 2);
  await last().answer(part([message(7)]));
  assert.deepEqual(last().place, { after: 7 });
  await last().answer(part([]));
  assert.deepEqual([asked.length, ids()], [3, [5, 6, 7]]);
});

test("a late answer of one room never shows under another", async () => {
  const { model, last, ids, history, opened } = world();
  await opened();
  void model.refresh([]);
  const newer = last();
  void model.readOlder();
  const older = last();
  await opened([message(20)], false, 2);
  await newer.answer(part([message(7)]));
  await older.answer(part([message(1)]));
  assert.deepEqual([history().room, ids()], [2, [20]]);
  void model.refresh([]);
  assert.deepEqual([last().room, last().place], [2, { after: 20 }]);
});

test("the first read of a room that arrives late is dropped, and a call that isn't confirmed is read again", async () => {
  const { model, last, ids } = world();
  void model.show(1);
  const late = last();
  void model.show(2);
  await late.answer(part([message(1)]));
  assert.deepEqual(ids(), []);
  assert.equal(readFrom([message(3, call("unconfirmed")), message(4)], []), 2);
});

test("a read that brought nothing moves nothing, also at the end", async () => {
  const { model, last, history, opened } = world();
  await opened();
  const before = history();
  void model.refresh([]);
  await last().answer(part([]));
  assert.equal(moveAfter(before, history(), true), "stay");
});

test("a failed read is said, keeps the text and goes away with the next one", async () => {
  const { model, last, ids, history, opened } = world();
  await opened();
  void model.refresh([]);
  await last().answer({ kind: "refused", message: "no" });
  assert.deepEqual([history().problem, ids()], ["no", [5, 6]]);
  void model.refresh([]);
  await last().answer(part([]));
  assert.equal(history().problem, "");
});

test("another room goes to the end, older messages keep the line, and new ones follow only at the end", async () => {
  const { model, last, history, opened } = world();
  await opened();
  const first = history();
  assert.equal(moveAfter(null, first, false), "end");
  void model.readOlder();
  await last().answer(part([message(4)]));
  assert.equal(moveAfter(first, history(), false), "keepLine");
  const before = history();
  void model.refresh([]);
  await last().answer(part([message(7)]));
  assert.deepEqual([moveAfter(before, history(), false), moveAfter(before, history(), true), moveAfter(history(), history(), false)], ["offer", "end", "stay"]);
});

test("a message keeps its identifier until it is saved, also after a reload, and a new text or quote has a new one", () => {
  const storage = memory();
  let count = 0;
  const opened = (id: number) => {
    const shown: Draft[] = [];
    const draft = createRoomDraft(keptDraft({ team: "team", kind: "room", id }, () => storage, () => 1, () => {}), () => `id${(count += 1)}`, (next) => shown.push(next));
    return { ...draft, last: () => shown.at(-1) ?? draft.first };
  };
  const room = opened(1);
  room.write("hello");
  const typed = room.last();
  room.write("hello");
  assert.deepEqual([room.last(), opened(1).first, opened(2).first.text], [typed, typed, ""]);
  room.write("hello!");
  assert.notEqual(room.last().id, typed.id);
  room.saved(typed);
  assert.deepEqual([room.last().text, opened(1).first.text], ["hello!", "hello!"]);
  const sent = room.last();
  room.saved(sent);
  assert.deepEqual([room.last().text, opened(1).first.text], ["", ""]);
  assert.notEqual(room.last().id, sent.id);
  const quote = { message: 7, from: "maple", text: "Which one?" };
  room.write("this one");
  const plain = room.last();
  room.reply(quote);
  assert.deepEqual([room.last().id === plain.id, room.last().quote, opened(1).first], [false, quote, room.last()]);
  room.write("that one");
  assert.deepEqual([room.last().text, room.last().quote], ["that one", quote]);
  room.saved(room.last());
  assert.deepEqual([room.last().quote, opened(1).first.quote], [null, null]);
});

test("a room is new until it is seen", () => {
  const storage = memory();
  const room = { id: 1, lastMessage: 4 };
  assert.equal(isNew(room, storage), true);
  see(room, storage);
  assert.deepEqual([isNew(room, storage), isNew({ id: 1, lastMessage: 5 }, storage), isNew({ id: 1, lastMessage: 0 }, storage)], [false, true, false]);
  see({ id: 1, lastMessage: 3 }, storage);
  assert.equal(isNew(room, storage), false);
});

test("each call says its state and reason, and offers what can be done", () => {
  assert.deepEqual(callLine(call("arrived")), { text: "maple: answering.", action: null });
  assert.deepEqual(callLine(call("failed", { reason: "error of the model", detail: "overloaded" })), { text: "maple: failed (error of the model: overloaded).", action: "callAgain" });
  assert.deepEqual(callLine(call("finished", { reason: "the bot passed" })), { text: "maple: answered (the bot passed).", action: null });
  assert.deepEqual(callLine(call(null, { kind: "over the limit", delivery: null })), { text: "maple wasn't called: the bots called each other too many times in a row.", action: "call" });
  assert.equal(callLine(call("waiting", { kind: "over the limit" })).action, null);
  assert.deepEqual(callLine(call("interrupted", { reason: "stopped by the user" })), { text: "maple: you stopped it.", action: null });
  assert.equal(callLine(call("interrupted", { reason: "stopped" })).text, "maple: interrupted (stopped).");
  const states = (["waiting", "sending", "unconfirmed", "interrupted", "cancelled"] as const).map((state) => callLine(call(state)).text);
  assert.deepEqual(states, ["maple: waiting.", "maple: being sent.", "maple: not confirmed.", "maple: interrupted.", "maple: not answered."]);
});

const nameOf = (bot: number) => ["maple", "pebble"][bot - 1] ?? "?";
const isOff = (bot: number) => bot === 2;

test("a bot that was already called shows its last call", () => {
  const messages = [message(1, call("finished")), message(2, call("failed", { reason: "stopped" }), call("waiting", { bot: 2, name: "pebble" })), message(3, call(null, { kind: "over the limit", delivery: null }))];
  assert.equal(alreadyCalledText(messages, 1, "maple"), "maple was already called. Its last call: maple: failed (stopped).");
  assert.equal(alreadyCalledText([], 1, "maple"), "maple was already called.");
});

test("each turn says who answers, who is next, who waits and who was passed over", () => {
  const lines = ([
    { kind: "answering", untilMilliseconds: null },
    { kind: "next", untilMilliseconds: 1 },
    { kind: "waits", for: 2, untilMilliseconds: null },
    { kind: "waits", for: null, untilMilliseconds: null },
    ...(["botOff", "botHeld", "inAnotherTurn", "questionOpen", "noAnswer"] as const).map((because) => ({ kind: "passed", because }) as const),
  ] as const).map((turn) => turnLine({ ...turn, bot: 1, message: 1 } as RoomTurnView, nameOf));
  assert.deepEqual(lines, ["maple is answering.", "maple is next.", "maple waits for pebble.", "maple waits.", "maple was passed over: it is off.", "maple was passed over: a message to it is held.", "maple was passed over: it is busy with something else.", "maple was passed over: it has a question open.", "maple was passed over: it took too long."]);
});

test("before the send the page says who answers, also when off, left or removed", () => {
  assert.equal(callsText({ bots: [1], absent: null }, nameOf, isOff), "Will answer: maple.");
  assert.equal(callsText({ bots: [2, 1], absent: null }, nameOf, isOff), "Will answer: pebble (off), maple. This calls 2 bots, and each one spends a turn.");
  assert.equal(callsText({ bots: [], absent: { name: "biscuit", because: "left" } }, nameOf, isOff), "No bot will answer. biscuit left the room.");
  assert.equal(callsText({ bots: [], absent: { name: "biscuit", because: "removed" } }, nameOf, isOff), "No bot will answer. biscuit was removed.");
});

test("rooms without bots that can answer say so, and removing one says the calls that wait", () => {
  assert.deepEqual([roomNotice([], () => true), roomNotice([1, 2], () => true), roomNotice([1, 2], (bot) => bot === 1)], ["This room has no bots.", "Every bot of this room is off.", null]);
  const open = { bot: 1, delivery: 1, message: 1, state: "waiting", reason: null, detail: null, waitingMessages: 1 } as const;
  assert.deepEqual([[], [open], [open, open]].map((openCalls) => removeText({ openCalls })), ["The room, its threads and its messages can't be read again.", "The room, its threads and its messages can't be read again. 1 call hasn't ended.", "The room, its threads and its messages can't be read again. 2 calls haven't ended."]);
  assert.deepEqual([authorName(message(1)), authorName({ author: { kind: "app", name: null } }), authorName({ author: { kind: "bot", bot: 1, name: "maple" } })], ["You", "The app", "maple"]);
});

test("each request goes to its route, and a refusal keeps the new calls", async () => {
  const asked: unknown[] = [];
  const requests = roomRequests(async (path, body) => {
    asked.push([path, body]);
    if (path.endsWith("/messages") && body) return Response.json({ error: { code: "calls_changed", message: "changed" }, calls: { bots: [2], absent: null } }, { status: 409 });
    if (path.endsWith("/remove")) return new Response(null, { status: 204 });
    return Response.json({ messages: [], hasMore: false } satisfies RoomMessagesAnswer);
  });
  await requests.messages(1, null);
  await requests.messages(1, { before: 3 });
  await requests.messages(1, { after: 0 });
  assert.deepEqual(await requests.send(1, { id: "i", text: "t", bots: [] }), { kind: "refused", code: "calls_changed", message: "changed", calls: { bots: [2], absent: null } });
  assert.deepEqual(await requests.removeMember(1, 2), { kind: "done", answer: null });
  await requests.callAgain(4);
  await requests.callOverLimit(5, 2);
  assert.deepEqual(asked, [["/api/rooms/1/messages", undefined], ["/api/rooms/1/messages?before=3", undefined], ["/api/rooms/1/messages?after=0", undefined], ["/api/rooms/1/messages", { id: "i", text: "t", bots: [] }], ["/api/rooms/1/members/2/remove", {}], ["/api/rooms/deliveries/4/call-again", {}], ["/api/rooms/messages/5/call-over-limit", { bot: 2 }]]);
  assert.equal((await roomRequests(async () => Promise.reject(new Error("off"))).remove(1)).kind, "refused");
});

test("a room opens at a message far from the end, and reads on in both directions", async () => {
  const { model, asked, last, ids, history } = world();
  void model.show(1);
  const newest = last();
  const finding = model.find(1, 20);
  void model.refresh([]);
  const [before, after] = asked.slice(-2);
  assert.deepEqual([before?.place, after?.place], [{ before: 20 }, { after: 19 }]);
  await newest.answer(part([message(90)]));
  await before?.answer(part([message(18), message(19)], true));
  await after?.answer(part([message(20), message(21)], true));
  assert.deepEqual([ids(), history().hasOlder, history().hasNewer], [[18, 19, 20, 21], true, true]);
  assert.equal(await finding, "shown");
  void model.readNewer();
  void model.readNewer();
  assert.deepEqual([last().place, asked.length], [{ after: 21 }, 4]);
  await last().answer(part([message(22)]));
  assert.deepEqual([ids(), history().hasNewer], [[18, 19, 20, 21, 22], false]);
  const count = asked.length;
  assert.equal(await model.find(1, 19), "shown");
  void model.readNewer();
  assert.equal(asked.length, count);
});

test("while the newest messages aren't shown, a change never leaves a hole in the list", async () => {
  const { model, asked, last, ids, history } = world();
  const finding = model.find(1, 20);
  await asked[0]?.answer(part([]));
  await asked[1]?.answer(part([message(20, call("waiting")), message(21)], true));
  await finding;
  void model.refresh([]);
  await last().answer(part([message(20, call("finished")), message(21), message(22)], true));
  assert.deepEqual([ids(), history().messages[0]?.calls[0]?.state, history().hasNewer], [[20, 21], "finished", true]);
  const count = asked.length;
  void model.refresh([]);
  assert.equal(asked.length, count);
  void model.showNewest();
  assert.deepEqual([last().place, history().isLoaded], [null, false]);
  await last().answer(part([message(90)], true));
  assert.deepEqual([ids(), history().hasNewer], [[90], false]);
});

test("a message that can't be read opens the room at the end and says so", async () => {
  for (const [around, finds, notice] of [[part([message(21)]), "gone", /isn't in the room anymore/], [part([]), "gone", /isn't in the room anymore/], [{ kind: "refused", message: "x" }, "notRead", /didn't give this message now/]] as const) {
    const { model, asked, last, ids } = world();
    const finding = model.find(1, 20);
    await asked[0]?.answer(part([]));
    await asked[1]?.answer(around);
    assert.equal(last().place, null);
    await last().answer(part([message(90)]));
    assert.deepEqual([await finding, ids()], [finds, [90]]);
    assert.match(notFoundText(finds) ?? "", notice);
  }
});

const at = (ids: readonly number[], hasNewer: boolean, isLoaded = true) => ({ room: 1, messages: ids.map((id) => message(id)), hasOlder: true, hasNewer, isLoaded, problem: "" });

test("the page doesn't jump to the end while newer messages aren't shown", () => {
  assert.equal(moveAfter(at([], false, false), at([5, 6], true), true), "stay");
  assert.equal(moveAfter(at([5, 6], true), at([5, 6, 7], false), true), "stay");
  assert.equal(moveAfter(at([5, 6], true), at([4, 5, 6], true), true), "keepLine");
  assert.equal(moveAfter(at([5, 6], true), at([], false, false), false), "end");
});

test("a message that arrives while the last part is read is read after it", async () => {
  const { model, asked, last, ids, history } = world();
  const finding = model.find(1, 20);
  await asked[0]?.answer(part([]));
  await asked[1]?.answer(part([message(20)], true));
  await finding;
  void model.readNewer();
  const newer = last();
  void model.refresh([]);
  await newer.answer(part([message(21)]));
  assert.deepEqual([last().place, asked.length], [{ after: 21 }, 4]);
  await last().answer(part([message(22)]));
  assert.deepEqual([ids(), history().hasNewer], [[20, 21, 22], false]);
});

test("a message that arrives while the room opens in the middle is read after it", async () => {
  const { model, asked, last, ids } = world();
  const finding = model.find(1, 20);
  void model.refresh([]);
  await asked[0]?.answer(part([]));
  await asked[1]?.answer(part([message(20)]));
  assert.deepEqual([last().place, asked.length], [{ after: 20 }, 3]);
  await last().answer(part([message(21)]));
  assert.deepEqual([await finding, ids()], ["shown", [20, 21]]);
});

test("a message found, or left for another one, has no notice", async () => {
  const { model, asked, ids } = world();
  const first = model.find(1, 20);
  const second = model.find(1, 30);
  await asked[0]?.answer(part([]));
  await asked[1]?.answer(part([message(20)]));
  assert.deepEqual([await first, ids()], ["replaced", []]);
  await asked[2]?.answer(part([]));
  await asked[3]?.answer(part([message(30)]));
  assert.equal(await second, "shown");
  assert.deepEqual([notFoundText("replaced"), notFoundText("shown"), notFoundText(null)], [null, null, null]);
});

test("a room that isn't in view keeps its new messages as new", () => {
  const storage = memory();
  const room = { id: 1, lastMessage: 4 };
  const inView = { isShown: true, isVisible: true };
  for (const hidden of [{ isShown: false }, { isVisible: false }]) {
    assert.deepEqual([seeShown(room, { ...inView, ...hidden }, storage), isNew(room, storage)], [false, true]);
  }
  assert.deepEqual([seeShown(null, inView, storage), seeShown(room, inView, storage), isNew(room, storage)], [false, true, false]);
});
