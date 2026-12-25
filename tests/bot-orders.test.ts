import assert from "node:assert/strict";
import test from "node:test";
import type { BotState, StoppedBy } from "../contract/team.ts";
import { asksUser } from "../web/inbox/waits.ts";
import { operatorTakenBackText, operatorText, orderLines, stoppedByOf, turnedOffAt, turnedOffText } from "../web/team/bot-orders.ts";

const at = new Date(2026, 11, 28, 14, 26).getTime();
const by: StoppedBy = { order: 4, bot: 1, name: "maple", reason: "It deletes files", atMilliseconds: at };
const stopped = (name: string, bot = 1) => ({ name, state: { kind: "off", reason: "stopped by a bot", stoppedBy: { ...by, bot } } as const });
const words = (text: string): string => text.replaceAll("\u00a0", " ");

test("a bot says who turned it off only when it is off because of another", () => {
  const others: readonly BotState[] = [{ kind: "off", reason: null }, { kind: "off", reason: "terminal closed" }, { kind: "turningOff" }, { kind: "ready" }];
  assert.deepEqual(stoppedByOf(stopped("cedar")), by);
  assert.deepEqual(others.map((state) => stoppedByOf({ state })), [null, null, null, null]);
  assert.equal(words(turnedOffText("cedar", by, at)), "maple turned cedar off at 14:26.");
  assert.equal(words(turnedOffAt(by, at + 86_400_000)), "Turned off by maple at 14:26 on Dec 28.");
});

test("the history says who, when and why, and a start has no reason", () => {
  const author = { bot: 1, name: "maple" };
  const lines = orderLines([{ id: 5, kind: "start", author, reason: null, atMilliseconds: at }, { id: 4, kind: "stop", author, reason: by.reason, atMilliseconds: at }], at + 86_400_000);
  assert.deepEqual(lines.map(({ text, time, reason }) => [text, words(time), reason]), [["Turned on by maple", "Dec 28, 14:26", null], ["Turned off by maple", "Dec 28, 14:26", by.reason]]);
});

test("taking the permission back says which bots stay off because of it", () => {
  const free = { name: "biscuit", state: { kind: "ready" } } as const;
  assert.equal(operatorTakenBackText(1, [free, stopped("walter", 2)]), "Taken back.");
  assert.equal(operatorTakenBackText(1, [free, stopped("cedar")]), "Taken back. cedar, which it turned off, stays off until you turn it on.");
  assert.equal(operatorTakenBackText(1, [stopped("cedar"), stopped("walter"), stopped("other", 2)]), "Taken back. 2 bots that it turned off stay off until you turn them on.");
  assert.deepEqual([operatorText(false, "Orchard"), operatorText(true, "Orchard")], ["It can't turn another bot on or off.", "Only the bots of Orchard, and never on again one that you turned off."]);
});

test("a bot that another one turned off tells something and doesn't count as waiting for the user", () => {
  assert.equal(asksUser({ kind: "off", reason: "stopped by a bot" }), false);
  assert.equal(asksUser({ kind: "off", reason: "terminal closed" }), true);
});
