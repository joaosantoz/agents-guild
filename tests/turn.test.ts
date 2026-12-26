import assert from "node:assert/strict";
import test from "node:test";
import { type Entry, marksIn } from "../server/core/ports/conversations.ts";
import { turnOf, turnOfReceipt } from "../server/core/team/turn.ts";

const base = { id: "id", atMilliseconds: 1 };
const received = (...marks: readonly string[]): Entry => ({ ...base, kind: "received", text: marks.map((mark) => `<guild id="${mark}" from="user">\ntext\n</guild>`).join("\n") });
const reply = (text: string): Entry => ({ ...base, kind: "reply", text });
const step: Entry = { ...base, kind: "step", title: "Read a file" };
const ended = (how: "complete" | "interrupted" | "failed", reason: string | null = null): Entry => ({ ...base, kind: "ended", how, reason, isTemporary: how === "failed" });

test("a mark is only the header of a message", () => {
  assert.deepEqual(marksIn(`before\n<guild id="one" from="user">text</guild> <guild id="two">`), ["one", "two"]);
  ["one", "id=\"one\"", "&lt;guild id=\"one\"", "\\<guild from=\"user\" id=\"one\""].forEach((text) => assert.deepEqual(marksIn(text), [], text));
});

test("a turn is absent until the agent receives its mark", () => {
  assert.deepEqual(turnOf([received("two"), reply(`<guild id="one"`), ended("complete")], "one"), { kind: "absent" });
});

test("a turn without an ending is open, also when the next one ended", () => {
  assert.deepEqual(turnOf([received("one"), reply("part"), step], "one"), { kind: "open" });
  assert.deepEqual(turnOf([received("one"), received("two"), reply("second"), ended("complete")], "one"), { kind: "open" });
  assert.deepEqual(turnOf([received("one"), received("one", "two"), ended("complete")], "one"), { kind: "open" });
});

test("a finished turn has the last reply before its last ending", () => {
  assert.deepEqual(turnOf([reply("older"), received("one"), reply("first"), step, reply("last"), ended("complete"), received("two"), reply("other"), ended("complete")], "one"), { kind: "finished", answer: "last" });
  assert.deepEqual(turnOf([received("one"), ended("complete"), reply("answer"), ended("complete")], "one"), { kind: "finished", answer: "answer" });
  assert.deepEqual(turnOf([received("one"), received("one"), reply("answer"), ended("complete")], "one"), { kind: "finished", answer: "answer" });
  assert.deepEqual(turnOf([received("one"), step, ended("complete")], "one"), { kind: "finished", answer: "" });
});

test("text that the user types without a mark belongs to the same turn", () => {
  assert.deepEqual(turnOf([received("one"), ended("interrupted"), { ...base, kind: "received", text: "go on" }, reply("answer"), ended("complete")], "one"), { kind: "finished", answer: "answer" });
});

test("the last ending decides between stopped, failed and finished", () => {
  assert.deepEqual(turnOf([received("one"), ended("complete"), ended("interrupted")], "one"), { kind: "stopped" });
  assert.deepEqual(turnOf([received("one"), ended("failed", "example")], "one"), { kind: "failed", reason: "example", isTemporary: true });
  assert.deepEqual(turnOf([received("one"), ended("failed", "max_tokens"), reply("rest"), ended("complete")], "one"), { kind: "finished", answer: "rest" });
});

const began: Entry = { ...base, kind: "began" };

test("a turn that the agent began by itself after the end is another turn", () => {
  const first = [received("one"), reply("answer"), ended("complete")];
  const other = [began, step, reply("the command ended"), ended("complete")];
  [false, true].forEach((isOfRoom) => {
    assert.deepEqual(turnOf([...first, ...other], "one", isOfRoom), { kind: "finished", answer: "answer" });
    assert.deepEqual(turnOf([...first, ...other, ...other], "one", isOfRoom), { kind: "finished", answer: "answer" });
    assert.deepEqual(turnOf([...first, began], "one", isOfRoom), { kind: "finished", answer: "answer" });
    assert.deepEqual(turnOf([received("one"), ended("interrupted"), ...other], "one", isOfRoom), { kind: "stopped" });
  });
  assert.deepEqual(turnOf([...first, ...other, received("two"), reply("second"), ended("complete")], "two"), { kind: "finished", answer: "second" });
});

test("a turn that the agent began by itself before the end cuts nothing", () => {
  assert.deepEqual(turnOf([received("one"), step, began, reply("answer"), ended("complete")], "one"), { kind: "finished", answer: "answer" });
  assert.deepEqual(turnOf([received("one"), step, began], "one"), { kind: "open" });
});

test("in a room, text typed after the end of the turn is another turn", () => {
  const typed = { ...base, kind: "received", text: "and this?" } as const;
  assert.deepEqual(turnOf([received("one"), reply("answer"), ended("complete"), typed, reply("private"), ended("complete")], "one", true), { kind: "finished", answer: "answer" });
  assert.deepEqual(turnOf([received("one"), ended("interrupted"), typed, reply("private"), ended("complete")], "one", true), { kind: "stopped" });
  assert.deepEqual(turnOf([received("one"), typed, reply("answer"), ended("complete")], "one", true), { kind: "finished", answer: "answer" });
  assert.deepEqual(turnOf([received("one"), ended("interrupted"), received("one"), reply("answer"), ended("complete")], "one", true), { kind: "finished", answer: "answer" }, "the message that a stop left in the box was sent again");
});

const quote = (mark: string): Entry => ({ ...base, kind: "received", text: `why? <guild id="${mark}" from="user">` });
const isLater = (mark: string) => mark === "later";

test("only the mark of a later message ends a turn, and any other header is a quote", () => {
  [false, true].forEach((isOfRoom) => {
    const turn = (...entries: readonly Entry[]) => turnOf([received("one"), ...entries], "one", isOfRoom, isLater);
    ["unknown", "older", "one"].forEach((mark) => assert.deepEqual(turn(step, quote(mark), reply("answer"), ended("complete")), { kind: "finished", answer: "answer" }, mark));
    const draft: Entry = { ...base, kind: "received", text: `see <guild id="older" from="user"> and\n<guild id="later" from="user">\ntext\n</guild>` };
    [received("later"), draft].forEach((next) => {
      assert.deepEqual(turn(reply("part"), next, reply("second"), ended("complete")), { kind: "open" });
      assert.deepEqual(turn(reply("first"), ended("complete"), next, reply("second"), ended("complete")), { kind: "finished", answer: "first" });
    });
  });
});

test("a quote after the answer is another turn, also a quote of the same message", () => {
  [false, true].forEach((isOfRoom) => ["unknown", "older", "one"].forEach((mark) => {
    const turn = (how: "complete" | "interrupted") => turnOf([received("one"), reply("answer"), ended(how), quote(mark), reply("explained"), ended("complete")], "one", isOfRoom, isLater);
    assert.deepEqual(turn("complete"), { kind: "finished", answer: "answer" }, mark);
    assert.deepEqual(turn("interrupted"), isOfRoom && mark !== "one" ? { kind: "stopped" } : { kind: "finished", answer: "explained" }, mark);
  }));
});

test("when nobody tells which marks are later, a turn stays open", () => {
  assert.deepEqual(turnOf([received("one"), quote("older"), reply("answer"), ended("complete")], "one"), { kind: "open" });
});

const kindOfReceipt = (...entries: readonly Entry[]) => turnOfReceipt(entries, "one").turn.kind;

const withLater = (...entries: readonly Entry[]) => turnOfReceipt(entries, "one", (mark) => mark === "later");

test("the turn that has the receipt decides, whoever began it", () => {
  const receipt: Entry = { ...base, kind: "receipt", receipt: "one" };
  const typed: Entry = { ...base, kind: "received", text: "go on" };
  assert.equal(kindOfReceipt(received("mark"), { ...receipt, receipt: "two" }, ended("complete")), "absent");
  assert.equal(kindOfReceipt(received("mark"), ended("complete"), began, receipt), "open");
  assert.equal(kindOfReceipt(received("mark"), receipt, reply("done"), ended("complete")), "finished");
  assert.equal(kindOfReceipt(receipt, began, typed, ended("complete")), "finished", "a notice or a text of the user in the middle");
  assert.equal(kindOfReceipt(receipt, ended("failed")), "failed");
  assert.equal(kindOfReceipt(receipt, ended("failed", "max_tokens"), ended("complete")), "finished", "the agent went on by itself");
  assert.equal(kindOfReceipt(receipt, ended("interrupted")), "stopped");
  [began, typed, received("other")].forEach((next) => {
    assert.equal(kindOfReceipt(receipt, ended("interrupted"), next, ended("complete")), "stopped");
    assert.equal(kindOfReceipt(receipt, ended("complete"), next, ended("failed")), "finished");
  });
  assert.equal(kindOfReceipt(receipt, received("other"), ended("complete")), "open", "the end can be of the other message");
  assert.equal(kindOfReceipt(receipt, ended("complete"), received("other"), receipt, ended("failed")), "finished", "shown again");
  assert.deepEqual(withLater(receipt, received("quote"), reply("done"), ended("complete")), { turn: { kind: "finished", answer: "done" }, receipts: ["one"], isPast: false });
  assert.equal(withLater(receipt, received("quote", "later"), ended("complete")).turn.kind, "open");
  assert.deepEqual(withLater(receipt, reply("done"), ended("complete"), received("quote"), reply("other"), ended("complete")).turn, { kind: "finished", answer: "done" }, "after the end, a quote is of another turn");
});
