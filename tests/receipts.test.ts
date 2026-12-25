import assert from "node:assert/strict";
import test from "node:test";
import { receiptsIn } from "../server/core/ports/conversations.ts";
import { turnOfReceipt } from "../server/core/team/turn.ts";
import { claude, claudeLine, devin, droid, filesOf, header, type Line, short, since, time, world } from "./conversation-kinds.ts";

const one = "1".repeat(32);
const two = "2".repeat(32);
const saved = (receipt: string) => `Result saved. Receipt: guild-receipt-${receipt}`;
const output = (content: unknown, second = 5, more: object = {}): Line => claudeLine("user", { content: [{ type: "tool_result", content }] }, { timestamp: time(second), ...more });
const given = since + 5000;

test("a receipt has one exact form", () => {
  assert.deepEqual(receiptsIn(`${saved(one)}\n${saved(two)}.`), [one, two]);
  [`guild-receipt-${one}1`, `guild-receipt-${one.slice(1)}`, `guild-receipt-${"g".repeat(32)}`, `my-guild-receipt-${one}`, `guild-receipt-${one}-more`, one].forEach((text) => assert.deepEqual(receiptsIn(text), [], text));
});

test("Claude Code: only the receipts of the output of a tool are read, in both of its forms", async (context) => {
  const { write, conversations, folder } = world(context, claude);
  write("one", [
    claude.received(saved(one)),
    ...claude.reply(saved(one)),
    output(`secret output\n${saved(one)}`),
    output([{ type: "text", text: "secret output" }, { type: "text", text: saved(two) }]),
    output(`${saved(one)}\n${saved(two)}`),
    output("secret output"),
    output(saved(one), 5, { isSidechain: true }),
  ]);
  const { entries } = await conversations.read(folder, "one", null);
  assert.deepEqual(short(entries).slice(3), [`receipt ${one}`, `receipt ${two}`, `receipt ${one}`, `receipt ${two}`]);
  assert.equal(JSON.stringify(entries).includes("secret"), false);
  assert.equal(new Set(entries.map(({ id }) => id)).size, entries.length - 2, "only the two that are repeated have the same id");
  const { entries: shown } = await conversations.readPage(folder, "one", null, "back");
  assert.equal(shown.some(({ kind }) => kind === "receipt"), false, "the page has none");
});

test("Claude Code: a receipt that is shown again is found in its first turn, also in another file", async (context) => {
  const { write, conversations, folder } = world(context, claude);
  write("newer", [output(saved(one), 30), ...claude.reply("later")], time(40));
  write("older", [claude.received(header("mark")), output(saved(one)), claudeLine("assistant", { content: "", stop_reason: "max_tokens" }), claude.received("again"), output(saved(one), 20), ...claude.reply("again")], time(20));
  const found = await conversations.findReceipt?.(folder, one, given);
  assert.deepEqual([found?.conversation, found?.arrivedAtMilliseconds], ["older", given]);
  const { entries } = await conversations.read(folder, "older", found?.position ?? null);
  assert.equal(turnOfReceipt(entries, one).turn.kind, "failed");
});

test("Claude Code: a receipt that the conversation doesn't have isn't found", async (context) => {
  const { write, conversations, folder } = world(context, claude);
  write("one", [output(saved(two), 5, { toolUseResult: { stdout: saved(one) } }), claude.received(saved(one)), output(saved(one), 5, { isSidechain: true }), ...claude.reply(saved(one))]);
  assert.equal(await conversations.findReceipt?.(folder, one, given), null);
  assert.equal(await conversations.findReceipt?.(`${folder}-other`, one, given), null);
});

test("Claude Code: the search ends at lines from over a minute before the receipt was given", async (context) => {
  const { write, conversations, folder } = filesOf(context, claude);
  const older = Array.from({ length: 50 }, (_, index) => output(`older ${index}`, -100 + index));
  write("one", [...older, output(saved(one)), output("a line with an older time", -50), ...claude.reply("done")]);
  const { mock } = context.mock.method(JSON, "parse");
  const found = await conversations.findReceipt?.(folder, one, given);
  const count = mock.callCount();
  mock.restore();
  assert.equal(found?.conversation, "one");
  assert.ok(count < 20, `${count} lines were parsed`);
});

test("Claude Code: a long line with a receipt is read, and one without it is still skipped", async (context) => {
  const { write, conversations, folder } = world(context, claude);
  const long = "é".repeat(40_000);
  write("one", [output(`${long}${saved(one)}`), output(long), { type: "api-request-blob", content: `${long}${saved(one)}"type":"tool_result"` }, ...claude.reply("done")]);
  const { mock } = context.mock.method(JSON, "parse");
  const { entries } = await conversations.read(folder, "one", null);
  const count = mock.callCount();
  mock.restore();
  assert.deepEqual(short(entries), [`receipt ${one}`, "reply done", "ended complete"]);
  assert.equal(count, 2, "the line with the receipt and the reply");
});

[droid, devin].forEach((kind) => test(`${kind.name}: receipts aren't looked for, because its format wasn't tested`, async (context) => {
  const { write, conversations, folder } = world(context, kind);
  write("one", [kind.toolResult(saved(one))]);
  assert.equal(conversations.findReceipt, undefined);
  assert.equal(short((await conversations.read(folder, "one", null)).entries).some((entry) => entry.startsWith("receipt")), false);
}));
