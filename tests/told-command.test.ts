import assert from "node:assert/strict";
import test from "node:test";
import type { BotCommand } from "../contract/team.ts";
import { afterCommand, commandRow, withCreated, withoutText } from "../web/team/command.ts";

const text = "You are ant.\nRun '/a b/guild'.";
const rowOf = (command: BotCommand | null) => commandRow({ name: "ant", agent: "helper", command });
const botWith = (id: number, command: BotCommand | null) => ({ id, name: "ant", agent: "helper", command });
const kept = "ant was created.";

test("the profile says how a bot knows the command, and nothing when the server doesn't say it", () => {
  assert.equal(rowOf(null), null);
  assert.deepEqual(rowOf({ kind: "inInstructions" }), { title: "Its instructions say how to write to the other bots", isDoubt: false, opened: null });
  assert.deepEqual(rowOf({ kind: "given", text }), { title: "The app tells it how to write to the other bots", isDoubt: false, opened: { before: "This text comes from the app, and not from you:", text, canCopy: false } });
  const doubt = rowOf({ kind: "ownOption", text });
  assert.deepEqual([doubt?.isDoubt, doubt?.opened?.text, doubt?.opened?.canCopy], [true, text, true]);
  assert.match(doubt?.opened?.before ?? "", /^The app can't give this text to helper: .* AGENTS\.md of ant, /);
});

test("the warning takes the place of the first text once, only when the created bot didn't receive the command", () => {
  const created = withCreated([], 7, kept);
  assert.equal(afterCommand(created, [botWith(7, null), botWith(8, { kind: "ownOption", text })]), created);
  const warned = afterCommand(created, [botWith(7, { kind: "ownOption", text })]);
  assert.deepEqual(warned.map((one) => one.text), ["ant may not know how to write to the other bots. Its profile says what to do."]);
  const closed = withoutText(warned, warned[0]?.text ?? "");
  assert.equal(afterCommand(closed, [botWith(7, { kind: "ownOption", text })]), closed);
  assert.deepEqual(closed.map((one) => one.text), [null]);
});

test("a bot that received the command never has the warning later, and one without a first text can have it", () => {
  const told = afterCommand(withCreated([], 7, kept), [botWith(7, { kind: "given", text })]);
  assert.deepEqual(told.map((one) => one.text), [kept]);
  assert.equal(afterCommand(told, [botWith(7, { kind: "ownOption", text })]), told);
  const silent = withoutText(withCreated([], 7, kept), kept);
  assert.match(afterCommand(silent, [botWith(7, { kind: "ownOption", text })])[0]?.text ?? "", /^ant may not know/);
});
