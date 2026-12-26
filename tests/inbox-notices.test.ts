import assert from "node:assert/strict";
import test from "node:test";
import type { InboxLineView } from "../contract/inbox.ts";
import { createNotices, millisecondsTogether, type Notice } from "../web/inbox/new-items.ts";

const common = { bot: 1, sinceMilliseconds: 0 };
const secret = "SECRET";
const asks = (call: number, bot = 1): InboxLineView => ({ ...common, bot, kind: "asks", call, calls: 1, paragraph: secret, place: { kind: "chat", delivery: 1 } });
const question = (bot = 1): InboxLineView => ({ ...common, bot, kind: "question", address: "t1", isKnown: true });
const failed = (...deliveries: readonly number[]): InboxLineView => ({ ...common, kind: "failed", failures: deliveries.map((delivery) => ({ delivery, room: null, message: null, reason: secret, text: secret })), lastFailureAtMilliseconds: null });
const names = new Map([[1, "maple"], [2, "pebble"]]);

function shared(limit = Infinity) {
  let saved: string | null = null;
  return {
    getItem: () => saved,
    setItem: (_: string, value: string) => {
      if (value.length > limit) throw new DOMException("full", "QuotaExceededError");
      saved = value;
    },
  };
}

function tab(storage = shared()) {
  const shown: Notice[] = [];
  const timers: (() => void)[] = [];
  const page = { isInUse: false, isAllowed: true };
  const look = createNotices({
    storage: () => storage,
    isInUse: () => page.isInUse,
    isAllowed: () => page.isAllowed,
    after: (milliseconds, work) => {
      assert.equal(milliseconds, millisecondsTogether);
      timers.push(work);
    },
    show: (notice) => shown.push(notice),
  });
  const see = (lines: readonly InboxLineView[], { team = "one", areQuestionsKnown = true } = {}) => look({ team, inbox: { lines, areQuestionsKnown, botsWithNameOfUser: [] }, nameOf: (bot) => names.get(bot) ?? null });
  const wait = () => timers.splice(0).forEach((work) => work());
  return { see, wait, shown, page, timers };
}
const check = (sinceMilliseconds: number) => ({ kind: "checkFailed", bot: 1, sinceMilliseconds, card: { number: 5, title: "One" } }) as const;

test("a new item makes one notice with the bot and never the text, and what was there when the page opened makes none", () => {
  const { see, wait, shown } = tab();
  see([asks(1)]);
  wait();
  assert.deepEqual(shown, []);
  see([asks(1), failed(7)]);
  see([asks(1), failed(7)]);
  wait();
  assert.deepEqual(shown, [{ title: "maple", body: "Has a message that failed", tag: "agents-guild one delivery 7", line: "failed 1" }]);
  assert.ok(!JSON.stringify(shown).includes(secret));
  see([asks(1), failed(7)]);
  wait();
  assert.equal(shown.length, 1);
});

test("several items together make one notice with their number, and one already solved isn't counted", () => {
  const { see, wait, shown, timers } = tab();
  see([]);
  see([asks(1)]);
  see([asks(1), asks(2, 2), question()]);
  see([asks(1), asks(2, 2)]);
  assert.equal(timers.length, 1);
  wait();
  assert.deepEqual(shown.map(({ title, body, line }) => [title, body, line]), [["2 new items in the Inbox", "maple, pebble", null]]);
  see([asks(1), asks(2, 2), failed(7, 8)]);
  wait();
  assert.deepEqual(shown.slice(1).map(({ title, body, line }) => [title, body, line]), [["2 new items in the Inbox", "maple", "failed 1"]]);
  see([asks(1), asks(2, 2), asks(3)]);
  see([asks(1), asks(2, 2)]);
  wait();
  assert.equal(shown.length, 2);
});

test("a second question in the same line, and a question opened again, are new items", () => {
  const { see, wait, shown } = tab();
  see([asks(1), question()]);
  see([asks(2), question()]);
  wait();
  see([asks(2)]);
  see([asks(2), question()]);
  wait();
  see([asks(2)]);
  see([asks(2), question()]);
  wait();
  assert.deepEqual(shown.map(({ body }) => body), ["Asks you", "Has a question open", "Has a question open"]);
});

test("a Check that fails again after the user ran it is a new item, and one that is still there isn't", () => {
  const { see, wait, shown } = tab();
  see([]);
  see([check(1)]);
  see([check(1)]);
  wait();
  see([check(2)]);
  wait();
  assert.deepEqual(shown.map(({ body }) => body), ["Has a Check that failed", "Has a Check that failed"]);
});

test("a question that disappears only because the terminals can't be seen isn't new when it comes back", () => {
  const { see, wait, shown } = tab();
  see([question()]);
  see([], { areQuestionsKnown: false });
  see([], { areQuestionsKnown: false });
  see([question()]);
  wait();
  assert.deepEqual(shown, []);
});

test("two tabs show one notice, and a page in use shows none in any tab", () => {
  const storage = shared();
  const [first, second] = [tab(storage), tab(storage)];
  const both = (lines: readonly InboxLineView[]) => [first, second].forEach(({ see }) => see(lines));
  const waitBoth = () => [first, second].forEach(({ wait }) => wait());
  both([]);
  both([asks(1)]);
  waitBoth();
  assert.deepEqual([first.shown.length, second.shown.length], [1, 0]);
  second.page.isInUse = true;
  both([asks(1), asks(2, 2)]);
  waitBoth();
  assert.deepEqual([first.shown.length, second.shown.length], [1, 0]);
  second.page.isInUse = false;
  both([asks(1), asks(2, 2), failed(7)]);
  first.page.isInUse = true;
  waitBoth();
  assert.deepEqual([first.shown.length, second.shown.length], [1, 0]);
});

test("two tabs that can't share what was told use the same tag", () => {
  const [first, second] = [tab(shared(0)), tab(shared(0))];
  first.see([]);
  second.see([]);
  first.see([asks(1), asks(2, 2)]);
  second.see([asks(1)]);
  second.see([asks(2, 2), asks(1)]);
  first.wait();
  second.wait();
  assert.equal(first.shown.length, 1);
  assert.equal(first.shown[0]?.tag, second.shown[0]?.tag);
});

test("without the permission nothing shows, also later for the same items", () => {
  const { see, wait, shown, page } = tab();
  page.isAllowed = false;
  see([]);
  see([asks(1)]);
  wait();
  page.isAllowed = true;
  see([asks(1)]);
  wait();
  assert.deepEqual(shown, []);
  see([asks(1), asks(2, 2)]);
  wait();
  assert.equal(shown.length, 1);
});

test("another team starts again with what it already has", () => {
  const { see, wait, shown } = tab();
  see([]);
  see([asks(1)]);
  see([asks(1), failed(7)], { team: "two" });
  wait();
  assert.deepEqual(shown, []);
  see([asks(1), failed(7, 8)], { team: "two" });
  wait();
  assert.deepEqual(shown.map(({ tag }) => tag), ["agents-guild two delivery 8"]);
});

test("what one team was told doesn't silence the same number in another team", () => {
  const storage = shared();
  for (const team of ["one", "two"]) {
    const { see, wait, shown } = tab(storage);
    see([], { team });
    see([asks(1)], { team });
    wait();
    assert.equal(shown.length, 1);
  }
});

test("an item of a bot that the page doesn't know makes no notice", () => {
  const { see, wait, shown } = tab();
  see([]);
  see([asks(1, 9)]);
  wait();
  assert.deepEqual(shown, []);
});

const off: InboxLineView = { ...common, kind: "off", reason: "terminal closed" };

test("a problem solved while no page was open is new again when it comes back", () => {
  for (const line of [question(), off]) {
    for (const isInUse of [false, true]) {
      const storage = shared();
      const first = tab(storage);
      first.page.isInUse = isInUse;
      first.see([]);
      first.see([line]);
      first.wait();
      const second = tab(storage);
      second.see([]);
      second.see([line]);
      second.wait();
      assert.equal(second.shown.length, 1);
    }
  }
});

test("a page that opens without seeing the terminals takes the questions as already there, and forgets the ones that ended", () => {
  const storage = shared();
  const first = tab(storage);
  first.see([]);
  first.see([question(1), question(2)]);
  first.wait();
  const second = tab(storage);
  second.see([], { areQuestionsKnown: false });
  second.see([question(1)]);
  second.wait();
  assert.deepEqual(second.shown, []);
  second.see([question(1), question(2)]);
  second.wait();
  assert.deepEqual(second.shown.map(({ title }) => title), ["pebble"]);
});

test("a page that opens without seeing the terminals still tells other problems, and what was told is kept while hidden", () => {
  const storage = shared();
  const first = tab(storage);
  first.see([]);
  first.see([question(), off]);
  first.wait();
  const second = tab(storage);
  second.see([], { areQuestionsKnown: false });
  assert.match(storage.getItem() ?? "", /question 1/);
  second.see([off], { areQuestionsKnown: false });
  second.wait();
  assert.deepEqual(second.shown.map(({ body }) => body), ["Was turned off by the app"]);
});

test("questions that were hidden when the page opened, or when the team changed, make no notice", () => {
  const { see, wait, shown } = tab();
  for (const team of ["one", "two"]) {
    see([], { team, areQuestionsKnown: false });
    see([question()], { team });
    wait();
    assert.deepEqual(shown, []);
  }
  see([question(), question(2)], { team: "two" });
  wait();
  assert.equal(shown.length, 1);
});

test("the limit of an agent makes no notice, because there is nothing to do", () => {
  const { see, wait, shown } = tab();
  see([]);
  see([{ ...common, kind: "limit", agent: "claude", bots: [1], nextTryAtMilliseconds: null }]);
  wait();
  assert.deepEqual(shown, []);
});

test("a bot that begins to work in silence is told once, and a limit isn't", () => {
  const { see, wait, shown } = tab();
  const silent = { ...common, kind: "silent", doing: null } as const;
  see([]);
  see([silent, { ...common, kind: "limit", agent: "claude", bots: [1], nextTryAtMilliseconds: null }]);
  wait();
  see([silent]);
  wait();
  assert.deepEqual(shown.map(({ title, body, line }) => [title, body, line]), [["maple", "Has nothing new for 20 minutes", "silent 1"]]);
});

const ended = (asked: number, text: string | null): InboxLineView => ({ ...common, kind: "needsUser", number: 5, run: 9, question: asked, text });

test("a card that ended without a result says so, and one with a question of the bot says that it asks", () => {
  const { see, wait, shown } = tab();
  see([]);
  see([ended(1, null)]);
  wait();
  see([ended(2, "Red or white?")]);
  wait();
  assert.deepEqual(shown.map(({ body }) => body), ["Ended without a result", "Asks you"]);
});
