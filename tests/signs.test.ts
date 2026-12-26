import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationEntry, Receiver, SentState } from "../contract/conversation.ts";
import type { OpenDelivery } from "../contract/queue.ts";
import { waitingOf } from "../web/conversation/between.ts";
import { onlyWaits, type Row, rowsOf, signLabel, signText } from "../web/conversation/signs.ts";
import { linesOf, shownOf } from "../web/conversation/text.ts";

const noon = new Date(2026, 4, 6, 12).getTime();
const names = ["maple", "walter", "pebble", "clover", "biscuit"];
type Sending = Extract<ConversationEntry, { readonly kind: "sent" }>;
const to = (bot: number, state: SentState = "finished", changes: Partial<Receiver> = {}): Receiver => ({ bot, name: names[bot] ?? "", delivery: bot * 10, state, reason: null, ...changes });
const sent = (id: string, ...receivers: readonly Receiver[]): Sending => ({ kind: "sent", id, atMilliseconds: noon, text: `the words of ${id}`, cutFrom: null, message: 7, to: receivers });
const from = (id: string, bot: number, state: SentState = "finished"): ConversationEntry => ({ kind: "message", id, atMilliseconds: noon, text: `the words of ${id}`, cutFrom: null, author: { kind: "bot", bot, name: names[bot] ?? "" }, delivery: 4, state, message: 9, quote: null });
const reply = (id: string): ConversationEntry => ({ kind: "reply", id, atMilliseconds: noon, text: id, cutFrom: null, message: 1 });
const step = (id: string): ConversationEntry => ({ kind: "step", id, atMilliseconds: noon, title: id });
const rows = (entries: readonly ConversationEntry[], before?: readonly Row[], firstNew: string | null = null) => rowsOf(linesOf(shownOf(entries, "maple", noon), firstNew, noon), before);
const placesOf = (all: readonly Row[]) => all.map(({ entry }) => (entry.kind === "sign" ? entry.messages.map(({ id }) => id).join("+") : entry.id));
const idsOf = (all: readonly Row[]) => all.map(({ entry }) => entry.id);
const textsOf = (...entries: readonly ConversationEntry[]) => rows(entries).flatMap(({ entry }) => (entry.kind === "sign" ? [signLabel(signText(entry.messages))] : []));

test("a sign says how many messages there are, their way and the bots", () => {
  assert.deepEqual(textsOf(sent("a", to(1))), ["Message to walter"]);
  assert.deepEqual(textsOf(from("a", 1)), ["Message from walter"]);
  assert.deepEqual(textsOf(sent("a", to(1)), sent("b", to(1))), ["2 messages to walter"]);
  assert.deepEqual(textsOf(from("a", 1), from("b", 2)), ["2 messages from walter and pebble"]);
  assert.deepEqual(textsOf(sent("a", to(1)), from("b", 1), sent("c", to(2))), ["3 messages with walter and pebble"]);
  assert.deepEqual(textsOf(sent("a", to(1), to(2), to(3))), ["Message to walter, pebble and clover"]);
});

test("a sign has no word of its messages", () => {
  assert.doesNotMatch(JSON.stringify(signText(rows([sent("a", to(1)), from("b", 2)]).flatMap(({ entry }) => (entry.kind === "sign" ? entry.messages : [])).map((one) => ({ ...one, others: [] })))), /words/);
});

test("a sign says first what went wrong, and then what waits", () => {
  assert.deepEqual((["waiting", "failed", "unconfirmed", "interrupted"] as const).flatMap((state) => textsOf(sent("a", to(1, state)))), ["Message to walter, Waiting to be sent", "Message to walter, Failed", "Message to walter, Not confirmed", "Message to walter, Interrupted"]);
  assert.deepEqual(textsOf(sent("a", to(1, "waiting"), to(2, "waiting"))), ["Message to walter and pebble, 2 waiting"]);
  assert.deepEqual(textsOf(sent("a", to(1, "waiting")), sent("b", to(1, "interrupted")), from("c", 1, "unconfirmed"), sent("d", to(1, "failed"))), ["4 messages with walter, 1 failed, 1 not confirmed, 1 interrupted, 1 waiting"]);
});

test("a message that is normal again, or that was cancelled, says nothing in the sign", () => {
  assert.deepEqual((["sending", "arrived", "finished", "cancelled"] as const).flatMap((state) => textsOf(sent("a", to(1, state)))), Array.from({ length: 4 }, () => "Message to walter"));
  assert.deepEqual(textsOf(sent("a", to(1, "failed", { waitCancelledAtMilliseconds: noon }))), ["Message to walter"]);
});

test("a text, a step, a message or an answer of the user, the first new one and another day end a sign", () => {
  const typed: ConversationEntry = { kind: "typed", id: "typed", atMilliseconds: noon, text: "hello", cutFrom: null };
  const answered: ConversationEntry = { kind: "answered", id: "answered", atMilliseconds: noon, from: "page", parts: [] };
  for (const middle of [reply("reply"), step("step"), typed, answered]) assert.deepEqual(placesOf(rows([sent("a", to(1)), from("b", 1), middle, sent("c", to(1))])), ["a+b", middle.id, "c"]);
  assert.deepEqual(placesOf(rows([sent("a", to(1)), from("b", 1)], undefined, "b")), ["a", "b"]);
  assert.deepEqual(placesOf(rows([{ ...sent("a", to(1)), atMilliseconds: noon - 24 * 60 * 60_000 }, sent("b", to(1))])), ["a", "b"]);
});

test("a sign keeps its id when a message joins it at its end or with an older part", () => {
  const first = rows([from("b", 1), reply("r")]);
  assert.deepEqual(idsOf(first), ["b", "r"]);
  const older = rows([reply("o"), sent("a", to(1)), from("b", 1), reply("r")], first);
  assert.deepEqual(placesOf(older), ["o", "a+b", "r"]);
  assert.deepEqual(idsOf(older), ["o", "b", "r"]);
  assert.deepEqual(idsOf(rows([reply("o"), sent("a", to(1)), from("b", 1), sent("c", to(2)), reply("r")], older)), ["o", "b", "r"]);
});

test("a group of steps keeps its id when a step joins it at its end or with an older part, and two groups never have the same one", () => {
  const first = rows([step("c"), step("d"), reply("r")]);
  assert.deepEqual(idsOf(first), ["c", "r"]);
  const older = rows([reply("o"), step("a"), step("b"), step("c"), step("d"), reply("r")], first);
  assert.deepEqual(older.map(({ entry }) => (entry.kind === "steps" ? entry.titles.length : 0)), [0, 4, 0]);
  assert.deepEqual(idsOf(older), ["o", "c", "r"]);
  assert.deepEqual(idsOf(rows([reply("o"), step("a"), step("b"), step("c"), step("d"), step("e"), reply("r"), step("f")], older)), ["o", "c", "r", "f"]);
  assert.equal(new Set(idsOf(rows([step("b"), reply("m"), step("c"), step("d")], older))).size, 3);
});

test("two parts of one sign never have the same id", () => {
  const before = rows([sent("a", to(1)), from("b", 1)], rows([from("b", 1)]));
  const ids = rows([sent("a", to(1)), reply("r"), from("b", 1)], before).map(({ entry }) => entry.id);
  assert.equal(new Set(ids).size, 3);
});

test("only a message that waits its turn is inside a sign", () => {
  const waiting: OpenDelivery = { id: 5, message: 9, author: { kind: "bot", bot: 1, name: "walter" }, roomName: null, text: "hello", createdAtMilliseconds: noon, state: "waiting", waitsBecause: { kind: "working" }, reason: null, tries: 0, nextTryAtMilliseconds: null, waysOut: ["cancel"] };
  assert.equal(onlyWaits(waiting), true);
  assert.equal(onlyWaits({ ...waiting, state: "sending", waysOut: [] }), true);
  for (const way of ["tryNow", "giveUp", "sendAgain", "newTerminal"] as const) assert.equal(onlyWaits({ ...waiting, waysOut: ["cancel", way] }), false);
  assert.equal(onlyWaits({ ...waiting, waitsBecause: { kind: "pairHeld", sinceMilliseconds: noon } }), false);
  assert.equal(onlyWaits({ ...waiting, state: "unconfirmed" }), false);
  assert.equal(onlyWaits({ ...waiting, limit: { of: "account", model: null, moment: "trying", untilMilliseconds: null, sinceMilliseconds: noon, triedAtMilliseconds: null } }), false);
  const own = waitingOf(waiting, "hello");
  assert.ok(own);
  assert.deepEqual(signText([own]), { lead: "Message from", others: own.others, problems: [], wait: null });
});
