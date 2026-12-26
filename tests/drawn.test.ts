import assert from "node:assert/strict";
import test from "node:test";
import type { ConversationEntry } from "../contract/conversation.ts";
import { drawnOf, rowsAtATime } from "../web/conversation/drawn.ts";
import { type Row, rowsOf } from "../web/conversation/signs.ts";
import { linesOf, shownOf } from "../web/conversation/text.ts";

const noon = new Date(2026, 4, 6, 12).getTime();
const reply = (number: number): ConversationEntry => ({ kind: "reply", id: `r${number}`, atMilliseconds: noon, text: "", cutFrom: null, message: null });
const replies = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => reply(from + index));
const step = (id: string): ConversationEntry => ({ kind: "step", id, atMilliseconds: noon, title: "ls" });
const between = (id: string): ConversationEntry => ({ kind: "sent", id, atMilliseconds: noon, text: "", cutFrom: null, message: 1, to: [{ bot: 2, name: "pebble", delivery: 1, state: "finished", reason: null }] });
const rows = (entries: readonly ConversationEntry[], firstNew: string | null = null) => rowsOf(linesOf(shownOf(entries, "maple", noon), firstNew, noon));
const firstOf = (drawn: readonly Row[]) => drawn[0]?.entry.id;

test("only the last rows are drawn at the opening, and a short conversation is whole", () => {
  assert.deepEqual([drawnOf(rows(replies(0, 100)), [], null).length, firstOf(drawnOf(rows(replies(0, 100)), [], null))], [rowsAtATime, `r${100 - rowsAtATime}`]);
  assert.equal(drawnOf(rows(replies(0, 5)), [], null).length, 5);
  assert.deepEqual(drawnOf([], [], null), []);
});

test("a new message takes out no row, and the rows before come above the first one", () => {
  const first = drawnOf(rows(replies(0, 100)), [], null);
  const next = drawnOf(rows(replies(0, 130)), first, null);
  assert.deepEqual([firstOf(next), next.length], [firstOf(first), rowsAtATime + 30]);
  const more = drawnOf(rows(replies(0, 130)), next, firstOf(next) ?? null);
  assert.deepEqual([firstOf(more), more.length], [`r${100 - 2 * rowsAtATime}`, 2 * rowsAtATime + 30]);
});

test("the first new answer and a message that was asked for are drawn, with rows above them", () => {
  assert.equal(firstOf(drawnOf(rows(replies(0, 100), "r40"), [], null)), `r${40 - rowsAtATime}`);
  assert.equal(firstOf(drawnOf(rows(replies(0, 100)), [], "r40")), `r${40 - rowsAtATime}`);
  assert.equal(firstOf(drawnOf(rows(replies(0, 100)), [], "r3")), "r0");
  assert.equal(firstOf(drawnOf(rows(replies(0, 100)), [], "gone")), `r${100 - rowsAtATime}`);
  assert.equal(firstOf(drawnOf(rows([...replies(0, 50), between("a"), between("b"), ...replies(50, 100)]), [], "b")), `r${50 - rowsAtATime}`);
});

test("an older part waits above, and a row that it joins stays drawn", () => {
  const whole = drawnOf(rows(replies(0, 10)), [], null);
  assert.equal(firstOf(drawnOf(rows(replies(-90, 10)), whole, null)), "r-14");
  for (const make of [step, between]) {
    const drawn = drawnOf(rows([make("b"), ...replies(0, 60)]), [], "b");
    assert.equal(firstOf(drawn), "b");
    const joined = drawnOf(rows([...replies(-90, 0), make("a"), make("b"), ...replies(0, 60)]), drawn, null);
    assert.equal(joined.length, 61);
  }
});
