import assert from "node:assert/strict";
import test from "node:test";
import type { Entry } from "../server/core/ports/conversations.ts";
import { laterTurnsOf } from "../server/core/team/later-turns.ts";
import type { Turn } from "../server/core/team/turn.ts";

const base = { id: "id", atMilliseconds: 1 };
const received = (mark: string): Entry => ({ ...base, kind: "received", text: `<guild id="${mark}" from="user">\ntext\n</guild>` });
const typed: Entry = { ...base, kind: "received", text: "and this?" };
const command: Entry = { ...base, id: "command", kind: "received", text: "<command-name>/model</command-name>", isCommand: true };
const reply = (text: string): Entry => ({ ...base, kind: "reply", text });
const step: Entry = { ...base, kind: "step", title: "Read a file" };
const ended = (how: "complete" | "interrupted" | "failed" = "complete"): Entry => ({ ...base, kind: "ended", how, reason: null, isTemporary: false });
const began = (...works: readonly string[]): Entry => ({ ...base, id: `began ${works.join("+")}`, kind: "began", works });
const notice = (...works: readonly string[]): Entry => ({ ...base, kind: "notice", works });
const unknown = (kind: "began" | "notice"): Entry => ({ ...base, kind });
const work = (key: string): Entry => ({ ...base, kind: "work", change: { kind: "answered", calls: [], work: { key, kind: "command", name: null, startedAtMilliseconds: 1 }, nameOfCall: false, stopped: [] } });

const first = [received("one"), reply("answer"), ended()];
const textOf = (turn: Turn) => (turn.kind === "finished" ? turn.answer : turn.kind);
const textsOf = (works: readonly string[], ...entries: readonly Entry[]) => laterTurnsOf([...first, ...entries], works).map(({ isOfAnswer, turn }) => (isOfAnswer ? textOf(turn) : "of nobody"));

test("a turn that begins with the end of a work belongs to the answer that left it", () => {
  assert.deepEqual(laterTurnsOf([...first, began("a"), step, reply("the tests passed"), ended()], ["a", "b"]), [{ id: "began a", works: ["a"], isOfAnswer: true, isAtLimit: false, isLast: true, turn: { kind: "finished", answer: "the tests passed" } }]);
  assert.deepEqual(textsOf(["b"], began("a"), reply("other"), ended()), []);
  assert.deepEqual(textsOf([], began("a"), reply("other"), ended()), []);
});

test("two works of one answer give one text for each turn", () => {
  assert.deepEqual(textsOf(["a", "b"], began("a"), reply("first"), ended(), began("b"), reply("second"), ended()), ["first", "second"]);
  for (const second of [began("b"), notice("b")]) assert.deepEqual(textsOf(["a", "b"], began("a"), second, reply("both"), ended()), ["both"], second.kind);
  assert.deepEqual(laterTurnsOf([...first, began("a", "b"), reply("both"), ended()], ["a", "b"])[0]?.works, ["a", "b"]);
});

test("a turn that was told anything else belongs to nobody", () => {
  for (const other of [began("other"), notice("other"), unknown("began"), unknown("notice"), received("two"), typed, command]) assert.deepEqual(textsOf(["a"], began("a"), other, reply("mixed"), ended()), ["of nobody"], JSON.stringify(other));
  assert.deepEqual(textsOf(["a"], began("other"), notice("a"), reply("mixed"), ended()), ["of nobody"]);
  assert.deepEqual(textsOf(["a"], began("a", "other"), reply("mixed"), ended()), ["of nobody"]);
  assert.deepEqual(textsOf(["a"], unknown("began"), reply("not known"), ended()), []);
});

test("the end of a work in the middle of the turn of a message belongs to that turn", () => {
  for (const told of [began("a"), notice("a")]) for (const message of [received("two"), typed]) assert.deepEqual(textsOf(["a"], message, step, told, reply("to the message"), ended()), ["of nobody"], `${told.kind} ${message.id}`);
});

test("only the last turn can still go on", () => {
  const isLast = (...entries: readonly Entry[]) => laterTurnsOf([...first, began("a"), reply("later"), ended(), ...entries], ["a"])[0]?.isLast;
  assert.deepEqual([isLast(), isLast(command), isLast(reply("more")), isLast(typed), isLast(received("two")), isLast(began("other"))], [true, true, true, false, false, false]);
});

test("a message before or after the later turn doesn't touch it", () => {
  const direct = [received("two"), reply("direct"), ended()];
  assert.deepEqual(textsOf(["a"], ...direct, began("a"), reply("later"), ended(), ...direct), ["later"]);
  assert.deepEqual(textsOf(["a"], began("a"), reply("later"), ended(), typed), ["later"]);
});

test("a command of the terminal begins a turn only if the agent writes after it", () => {
  assert.deepEqual(textsOf(["a"], command, command, began("a"), reply("later"), ended(), command), ["later"]);
  assert.deepEqual(textsOf(["a"], command, began("a"), ended("failed"), reply("later"), ended()), ["later"]);
  assert.deepEqual(textsOf(["a"], command, reply("working"), began("a"), reply("mixed"), ended()), ["of nobody"]);
  assert.deepEqual(textsOf(["a"], began("a"), reply("later"), ended(), command, reply("of the command"), ended()), ["later"]);
});

test("a later turn has the last end, and only a complete one has a text", () => {
  assert.deepEqual(textsOf(["a"], began("a"), reply("part")), ["open"]);
  assert.deepEqual(textsOf(["a"], began("a"), reply("part"), ended("failed")), ["failed"]);
  assert.deepEqual(textsOf(["a"], began("a"), reply("part"), ended("interrupted")), ["stopped"]);
  assert.deepEqual(textsOf(["a"], began("a"), ended("failed"), reply("rest"), ended()), ["rest"]);
  assert.deepEqual(textsOf(["a"], began("a"), ended("failed"), reply("rest"), notice("other"), ended()), ["of nobody"]);
  assert.deepEqual(textsOf(["a"], began("a"), ended("failed"), reply("rest"), began("other"), ended()), ["of nobody"]);
});

test("the work that a later turn leaves is of that turn", () => {
  const entries = [...first, began("a"), work("b"), reply("still running"), ended(), began("b"), reply("done"), ended()];
  const [later, ...others] = laterTurnsOf(entries, ["a"]);
  assert.deepEqual([later?.turn.kind === "finished" && later.turn.works?.map(({ key }) => key), others], [["b"], []]);
  assert.deepEqual(laterTurnsOf(entries, ["b"]).map(({ turn }) => turn.kind === "finished" && turn.answer), ["done"]);
});
