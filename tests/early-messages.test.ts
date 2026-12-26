import assert from "node:assert/strict";
import { appendFileSync, rmSync, statSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { type Entry, receiptStart } from "../server/core/ports/conversations.ts";
import { turnOf, turnOfReceipt } from "../server/core/team/turn.ts";
import { claude, claudeLine, devin, droid, entriesOf, filesOf, header, type Line, since, text, time, world } from "./conversation-kinds.ts";

const [host, early, other] = ["host-mark", "early-mark", "other-mark"];
const at = (second: number) => since + second * 1000;
const queue = (operation: string, content?: string): Line => ({ type: "queue-operation", operation, timestamp: time(6), ...(content !== undefined && { content }) });
const enqueue = (mark = early) => queue("enqueue", header(mark));
const remove = (mark = early) => queue("remove", header(mark));
const dequeue = queue("dequeue");
const attachment = (mark = early): Line => ({ type: "attachment", uuid: "a", timestamp: time(7), attachment: { type: "queued_command", commandMode: "prompt", origin: { kind: "human" }, prompt: header(mark) } });
const received = (mark = early) => claude.received(header(mark), time(8));
const copyOfRequest: Line = { type: "api-request-blob", content: header(early) };
const tool = claudeLine("assistant", { content: [{ type: "tool_use", name: "Bash", input: {} }], stop_reason: "tool_use" });
const result = claudeLine("user", { content: [{ type: "tool_result", content: "ok" }] });
const interrupted = claudeLine("user", { content: text("[Request interrupted by user]") }, { interruptedMessageId: "m" });
const summary = claudeLine("user", { content: "a summary" }, { isCompactSummary: true });
const failed = claudeLine("assistant", { content: text("API Error"), stop_reason: "stop_sequence" }, { isApiErrorMessage: true, apiErrorStatus: 500 });
const answer = claude.reply("the whole answer");
const begins = [received(host), tool];
const [entered, began, waits] = [{ kind: "enteredTurn", atMilliseconds: at(7) }, { kind: "beganTurn", atMilliseconds: at(8) }, { kind: "waitsInAgent", atMilliseconds: at(6) }] as const;
const notKnown = { kind: "notKnown" } as const;

const entry = (more: object) => ({ id: "e", atMilliseconds: 1, ...more }) as Entry;

async function placeIn(context: TestContext, lines: readonly Line[], mark = early) {
  const { write, conversations, folder } = world(context, claude);
  write("one", lines);
  return conversations.earlyPlaceOf?.(folder, "one", mark, null);
}

const enters = [enqueue(), remove(), result, attachment(), copyOfRequest];
const finished = { kind: "finished", answer: "the whole answer" };

// Each moment of the proof: the lines after the ones that begin the turn, where the message is, and how the turn before it ends.
const moments: readonly (readonly [string, readonly Line[], object, object])[] = [
  ["during a tool", [...enters, ...answer], entered, finished],
  ["during an answer that then uses a tool", [enqueue(), tool, tool, remove(), result, attachment(), copyOfRequest, ...answer], entered, finished],
  ["during the last answer", [result, enqueue(), dequeue, ...answer, received(), ...claude.reply("another")], began, finished],
  ["at the end of the turn, with only the line of the user", [result, ...answer, received(), ...claude.reply("another")], began, finished],
  ["at the end of the turn, refused with nothing typed", [result, ...answer], notKnown, finished],
  ["two in a row, during a tool", [enqueue(), enqueue(other), remove(), remove(other), result, attachment(), attachment(other), ...answer], entered, finished],
  ["two in a row, during the last answer", [result, enqueue(), enqueue(other), dequeue, dequeue, ...answer, received(), received(other), ...claude.reply("another")], began, finished],
  ["before a permission or a question that is answered", [enqueue(), tool, tool, { type: "call-started", timestamp: time(6) }, remove(), result, attachment(), ...answer], entered, finished],
  ["before a permission or a question that is closed with Esc", [enqueue(), tool, { type: "declined-call", timestamp: time(6) }, dequeue, result, interrupted, received(), ...claude.reply("another")], began, { kind: "stopped" }],
  ["a Stop after it entered", [...enters, interrupted], entered, { kind: "stopped" }],
  ["a Stop while it waited", [enqueue(), dequeue, result, interrupted, received(), ...claude.reply("another")], began, { kind: "stopped" }],
  ["the terminal ended while it waited", [enqueue()], waits, { kind: "open" }],
  ["the terminal ended while it waited, and the conversation was opened again", [enqueue(), { type: "last-prompt" }, { type: "mode" }, { type: "permission-mode" }], waits, { kind: "open" }],
  ["the request that has it fails, and the next one works", [...enters, { type: "api-request" }, { type: "api-request" }, ...answer], entered, finished],
  ["the request that has it fails for good", [...enters, failed], entered, { kind: "failed", reason: "API Error", isTemporary: true }],
  ["during /compact", [result, ...answer, summary, received(), ...claude.reply("another")], began, finished],
  ["during the automatic compaction, and in a tool just before it", [enqueue(), result, summary, remove(), attachment(), ...answer], entered, finished],
];

moments.forEach(([moment, lines, place, turn]) => {
  test(`Claude Code: a message sent during a turn, ${moment}`, async (context) => {
    assert.deepEqual(await placeIn(context, [...begins, ...lines]), place);
    assert.deepEqual(turnOf(await entriesOf(context, claude, [...begins, ...lines]), host), turn);
  });
});

test("Claude Code: two messages sent in a row have each their own place", async (context) => {
  assert.deepEqual(await placeIn(context, [...begins, enqueue(), enqueue(other), remove(), attachment()], other), waits);
  assert.deepEqual(await placeIn(context, [...begins, enqueue(), enqueue(other), remove(), remove(other), attachment(), attachment(other)], other), entered);
});

test("Claude Code: what isn't known after a message that waited is never said to wait", async (context) => {
  const cases: Readonly<Record<string, readonly Line[]>> = {
    "taken out, and nothing says where it went": [remove()],
    "one was taken out, without its name": [dequeue],
    "one was removed, without its text": [queue("remove")],
    "a new operation": [queue("popAll")],
    "a line without a type": [{ operation: "remove" }],
    "a copy of the request that has it": [copyOfRequest],
    "a new kind of line with it": [{ type: "queued-message", timestamp: time(7), content: header(early) }],
    "an attachment of another kind with it": [{ ...attachment(), attachment: { type: "other", prompt: header(early) } }],
    "one that a subagent received": [{ ...received(), isSidechain: true }],
    "one that the user didn't write": [{ ...received(), origin: { kind: "peer" } }],
  };
  for (const [name, lines] of Object.entries(cases)) assert.deepEqual(await placeIn(context, [...begins, enqueue(), ...lines]), notKnown, name);
});

test("Claude Code: a cut line, at the end or in the middle, says nothing about a message that waited", async (context) => {
  const { write, conversations, folder, pathOf } = filesOf(context, claude);
  const place = () => conversations.earlyPlaceOf?.(folder, "one", early, null);
  write("one", [...begins, enqueue()]);
  assert.deepEqual(await place(), waits);
  appendFileSync(pathOf("one"), '{"type":"queue-oper');
  assert.deepEqual(await place(), notKnown);
  appendFileSync(pathOf("one"), `\n${JSON.stringify({ type: "mode" })}\n`);
  assert.deepEqual(await place(), notKnown);
  appendFileSync(pathOf("one"), `${JSON.stringify(attachment())}\n{"type":"ass`);
  assert.deepEqual(await place(), entered);
});

test("Claude Code: a quote of the mark isn't the message, before it and after it", async (context) => {
  const quote = claude.received(`why? ${header(early)}`, time(9));
  assert.deepEqual(await placeIn(context, [...begins, quote]), notKnown);
  assert.deepEqual(await placeIn(context, [...begins, queue("enqueue", `why? ${header(early)}`)]), notKnown);
  assert.deepEqual(await placeIn(context, [...begins, enqueue(), quote]), notKnown);
  assert.deepEqual(await placeIn(context, [...begins, enqueue(), quote, remove(), attachment(), quote]), entered);
  assert.deepEqual(await placeIn(context, [...begins, enqueue(), dequeue, ...answer, received(), attachment()]), began);
});

test("Claude Code: the place of a message is read from the position given, to the end of a long file", async (context) => {
  const { write, conversations, folder, pathOf } = filesOf(context, claude);
  const long = claudeLine("user", { content: [{ type: "tool_result", content: "x".repeat(700_000) }] });
  write("one", [received(), ...begins]);
  const position = `${statSync(pathOf("one")).size}:0`;
  const add = (...lines: readonly Line[]) => appendFileSync(pathOf("one"), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  const place = () => conversations.earlyPlaceOf?.(folder, "one", early, position);
  assert.deepEqual(await place(), notKnown);
  add(enqueue(), long, long, long);
  assert.deepEqual(await place(), waits);
  add(remove(), attachment());
  assert.deepEqual(await place(), entered);
  rmSync(pathOf("one"));
  await assert.rejects(async () => place(), /ENOENT/);
});

test("the other agents don't say where a message sent during a turn is", (context) => {
  assert.deepEqual([droid, devin].map((kind) => world(context, kind).conversations.earlyPlaceOf), [undefined, undefined]);
});

test("Claude Code: a message that entered has the same end as the turn, and one that came after the end doesn't change it", async (context) => {
  const entries = await entriesOf(context, claude, [...begins, ...enters, ...answer]);
  assert.deepEqual([turnOf(entries, host), turnOf(entries, early)], [finished, finished]);
  assert.deepEqual(turnOf(await entriesOf(context, claude, [...begins, result, ...answer, tool, attachment(), ...claude.reply("another")]), host), finished);
  assert.deepEqual(turnOf(await entriesOf(context, claude, [...begins, received(), ...answer]), host), { kind: "open" });
});

test("Claude Code: a message that entered another turn isn't part of one that never ended", async (context) => {
  const dead = [received(host), tool];
  const notice = claudeLine("user", { content: "<task-notification></task-notification>" }, { origin: { kind: "task-notification" } });
  for (const begin of [claude.received("go on with the other thing"), notice]) assert.deepEqual(turnOf(await entriesOf(context, claude, [...dead, begin, tool, attachment(), ...answer]), host), { kind: "open" });
  assert.deepEqual(turnOf(await entriesOf(context, claude, [...dead, claude.received("<command-name>/model</command-name>"), received(host), attachment(other), attachment(), ...answer]), host), finished);
  const receipt = `${receiptStart}${"1".repeat(32)}`;
  const given = [{ kind: "receipt", receipt }, { kind: "received", text: "go on" }, { kind: "received", text: header(early), enteredTurn: true }, { kind: "reply", text: "another" }, { kind: "ended", how: "complete" }].map(entry);
  assert.deepEqual(turnOfReceipt(given, receipt), { turn: { kind: "open" }, receipts: [receipt], isPast: true });
});

test("Claude Code: a message is part of a turn that went on by itself after an error, and not of one that stopped there", async (context) => {
  const cut = claudeLine("assistant", { content: text("half"), stop_reason: "max_tokens" });
  const turn = async (...lines: readonly Line[]) => {
    const entries = await entriesOf(context, claude, [received(host), ...lines]);
    return [false, true].map((isOfRoom) => turnOf(entries, host, isOfRoom));
  };
  assert.deepEqual(await turn(cut, tool, attachment(), ...answer), [finished, finished]);
  const stopped = { kind: "failed", reason: "max_tokens", isTemporary: false };
  assert.deepEqual(await turn(cut, attachment(), ...answer), [stopped, stopped]);
  assert.deepEqual(await turn(interrupted, tool, attachment(), ...answer), [{ kind: "stopped" }, { kind: "stopped" }]);
});

test("a result ends with the turn that a message entered, and not with one that began", () => {
  const receipt = `${receiptStart}${"1".repeat(32)}`;
  const given = entry({ kind: "receipt", receipt });
  const ended = [entry({ kind: "reply", text: "done" }), entry({ kind: "ended", how: "complete", reason: null, isTemporary: false })];
  const message = entry({ kind: "received", text: header(early) });
  assert.deepEqual(turnOfReceipt([given, { ...message, enteredTurn: true } as Entry, ...ended], receipt).turn, { kind: "finished", answer: "done" });
  assert.deepEqual(turnOfReceipt([given, message, ...ended], receipt).turn, { kind: "open" });
});
