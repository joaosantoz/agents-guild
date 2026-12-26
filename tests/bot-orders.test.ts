import assert from "node:assert/strict";
import test from "node:test";
import type { BotState, StoppedBy } from "../contract/team.ts";
import { asksUser } from "../web/inbox/waits.ts";
import { heldUpText, lastOrderText, operatorTakenBackText, operatorText, orderLines, ordersInForce, stoppedByOf, turnedOffAt, turnedOffText } from "../web/team/bot-orders.ts";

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

test("a bot that another one turned off tells something and counts as waiting for the user only while something waits for it", () => {
  const off = { kind: "off", bot: 1, sinceMilliseconds: 1 } as const;
  const none = { cards: 0, messages: 0, rooms: 0 };
  assert.equal(asksUser({ ...off, reason: "stopped by a bot" }), false);
  assert.equal(asksUser({ ...off, reason: "stopped by a bot", waiting: none }), false);
  for (const one of ["cards", "messages", "rooms"]) assert.equal(asksUser({ ...off, reason: "stopped by a bot", waiting: { ...none, [one]: 1 } }), true, one);
  assert.equal(asksUser({ kind: "limit", bot: 1, sinceMilliseconds: 1, agent: "claude", bots: [1], nextTryAtMilliseconds: null }), false);
  assert.equal(asksUser({ kind: "silent", bot: 1, sinceMilliseconds: 1, doing: null }), false);
  assert.equal(asksUser({ ...off, reason: "terminal closed" }), true);
});

const text = (cards: number, messages: number, rooms: number) => heldUpText("walter", { cards, messages, rooms });

test("what waits for the bot has only what isn't zero, in one sentence", () => {
  assert.deepEqual([text(0, 0, 0), text(0, 1, 0), text(1, 2, 0)], [null, "1 message waits for walter.", "1 card and 2 messages wait for walter."]);
  assert.equal(text(2, 1, 1), "2 cards, 1 message and 1 room wait for walter.");
});

test("the last order says what the bot did, and the orders in force are only its own", () => {
  const on = { bot: 2, name: "walter" };
  assert.equal(words(lastOrderText({ kind: "stop", on, atMilliseconds: at }, at)), "Last time: turned walter off at 14:26.");
  assert.equal(words(lastOrderText({ kind: "start", on, atMilliseconds: at }, at)), "Last time: turned walter on at 14:26.");
  assert.deepEqual([ordersInForce(1, [stopped("cedar"), stopped("walter", 2)]), ordersInForce(1, [])], ["4", ""]);
});
