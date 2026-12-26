import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationEntry, Receiver } from "../contract/conversation.ts";
import { hasMoreThanWords, namesText } from "../web/conversation/between.ts";
import { moveAfter } from "../web/conversation/scroll.ts";
import { entryOf } from "../web/conversation/target.ts";
import { linesOf, shownOf } from "../web/conversation/text.ts";

const now = new Date(2026, 4, 6, 14, 32).getTime();
const to = (bot: number, name: string, changes: Partial<Receiver> = {}): Receiver => ({ bot, name, delivery: bot * 10, state: "finished", reason: null, ...changes });
const sent = (id: string, ...receivers: readonly Receiver[]): ConversationEntry => ({ kind: "sent", id, atMilliseconds: now, text: id, cutFrom: null, message: 7, to: receivers });
const reply = (id: string): ConversationEntry => ({ kind: "reply", id, atMilliseconds: now, text: id, cutFrom: null, message: 1 });
const received: ConversationEntry = { kind: "message", id: "r", atMilliseconds: now, text: "hello", cutFrom: null, author: { kind: "bot", bot: 2, name: "pebble" }, delivery: 4, state: "finished", message: 9, quote: null };
const conversation = (...entries: readonly ConversationEntry[]) => ({ bot: 1, entries, older: null, newer: null, hasNewer: false, part: 0, found: null, failed: null, isLoaded: true, startedAgain: false, replacements: 0, problem: "" });
const statesOf = (...receivers: readonly Receiver[]) => shownOf([sent("s", ...receivers)], "maple", now).flatMap((one) => (one.kind === "between" ? one.states : []));

test("only the bots that a message didn't reach have a state, with the name when there is more than one", () => {
  assert.deepEqual(statesOf(to(2, "pebble"), to(3, "ant", { state: "arrived" }), to(4, "bee", { state: "sending" })), []);
  assert.deepEqual(statesOf(to(2, "pebble", { state: "waiting" })), ["Waiting to be sent"]);
  assert.deepEqual(statesOf(to(2, "pebble"), to(3, "ant", { state: "waiting" }), to(4, "bee", { state: "failed", reason: "Its terminal is closed." })), ["ant: Waiting to be sent", "bee: Failed. Its terminal is closed."]);
  assert.deepEqual(["unconfirmed", "cancelled", "interrupted", "failed"].flatMap((state) => statesOf(to(2, "pebble", { state: state as Receiver["state"] }))), ["Not confirmed", "Cancelled", "Interrupted", "Failed."]);
  assert.match(statesOf(to(2, "pebble", { state: "failed", waitCancelledAtMilliseconds: now }))[0] ?? "", /^Not continued\. You cancelled the wait at\s14:32\. What pebble did/);
});

test("a message between bots says its way, and the files of its text are of who wrote it", () => {
  const [mine, other] = shownOf([sent("s", to(2, "pebble"), to(3, "ant")), received], "maple", now);
  assert.ok(mine?.kind === "between" && other?.kind === "between");
  assert.deepEqual([mine.way, mine.others.map(({ name }) => name), mine.writer], ["To", ["pebble", "ant"], null]);
  assert.deepEqual([other.way, other.others.map(({ name }) => name), other.writer], ["From", ["pebble"], { bot: 2, name: "pebble" }]);
});

test("a message between bots begins a new part of the conversation", () => {
  const lines = linesOf(shownOf([reply("a"), sent("s", to(2, "pebble")), reply("b"), reply("c")], "maple", now), null, now);
  assert.deepEqual(lines.map(({ isSameWriter }) => isSameWriter), [false, false, false, true]);
});

test("the name opens the same message in the other conversation, also when it was sent again", () => {
  const [mine, other] = shownOf([sent("s", to(2, "pebble", { delivery: 4 })), received], "maple", now);
  assert.ok(mine?.kind === "between" && other?.kind === "between");
  const [toReceiver, toAuthor] = [mine.others[0]?.target, other.others[0]?.target];
  assert.ok(toReceiver && toAuthor);
  assert.equal(entryOf([reply("a"), received], toReceiver), "r");
  const again: ConversationEntry = { ...sent("again", to(1, "maple", { delivery: 99 })), message: 9 } as ConversationEntry;
  assert.equal(entryOf([sent("s", to(1, "maple")), again], toAuthor), "again");
  assert.equal(entryOf([sent("s", to(2, "pebble", { delivery: 4 }))], toReceiver), null);
});

test("a message between bots doesn't offer to go to the new text", () => {
  assert.equal(moveAfter(conversation(reply("a")), conversation(reply("a"), sent("s", to(2, "pebble"))), false), "stay");
  assert.equal(moveAfter(conversation(reply("a")), conversation(reply("a"), received), false), "stay");
  assert.equal(moveAfter(conversation(reply("a")), conversation(reply("a"), reply("b")), false), "offer");
});

test("an older part that brings the first text above a turn of only steps keeps the line", () => {
  const step: ConversationEntry = { kind: "step", id: "step", atMilliseconds: now, title: "ls" };
  assert.equal(moveAfter(conversation(step), conversation(reply("a"), step), false), "keepLine");
});

test("the names of a message are one text", () => {
  assert.deepEqual([["a"], ["a", "b"], ["a", "b", "c"]].map(namesText), ["a", "a and b", "a, b and c"]);
});

test("a text has more than its two lines when they lose a format, a new line or a path", () => {
  assert.deepEqual(["only words.", "", " words \n"].map(hasMoreThanWords), [false, false, false]);
  assert.deepEqual(["**bold**", "one\ntwo", "one\n\ntwo", "- one", "see docs/report.md", "see https://a.example", "a ".repeat(600)].map(hasMoreThanWords), Array.from({ length: 7 }, () => true));
});
