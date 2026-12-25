import assert from "node:assert/strict";
import test from "node:test";
import type { ClosedPermission, OpenPermission, PermissionContent } from "../contract/permission.ts";
import type { Attempt } from "../web/permissions/model.ts";
import { askedText, endedOf, footOf, offText, onlyTerminal, runLines, type Seen } from "../web/permissions/text.ts";

const now = new Date(2026, 11, 25, 13, 20).getTime();
const open = (answer: OpenPermission["answer"] = { kind: "here" }, changes: Partial<OpenPermission> = {}): OpenPermission => ({ request: "one", askedAtMilliseconds: 0, asks: "command", tool: null, answer, ...changes });
const tried = (kind: Attempt["kind"], changes: Partial<Attempt> = {}): Attempt => ({ request: "one", decision: "allow", counted: null, kind, atMilliseconds: now, ...changes });
const foot = (changes: Partial<Seen> = {}, answer?: OpenPermission["answer"]) => footOf(open(answer), { attempt: null, isConnected: true, isRead: true, linesBelow: 0, isReady: true, now, ...changes });
const closed = (how: ClosedPermission["how"]): ClosedPermission => ({ request: "one", closedAtMilliseconds: now, how });
const ended = (how: ClosedPermission["how"], attempt: Attempt | null = null, changes: object = {}) => endedOf(closed(how), { attempt, watched: { request: "one", wasSent: false }, hasNext: false, now, ...changes });
const plain = (text: string) => text.replaceAll(/\s/g, " ");
const opposite = tried("alreadyAnswered", { decision: "deny", counted: "allow" });

test("the buttons are on only when the command was read, with a connection, and nothing was sent", () => {
  assert.deepEqual(foot(), { text: "", isWarning: false, buttons: "on" });
  assert.equal(foot({ isReady: false }).buttons, "off");
  assert.deepEqual(foot({ isRead: false, linesBelow: 34 }), { text: "Read to the end to answer. 34 more lines.", isWarning: false, buttons: "off" });
  assert.deepEqual([foot({ isConnected: false }).buttons, foot({ isConnected: false }).text], ["off", "No connection. Your answer can't be sent now."]);
  (["sending", "sent", "lost", "alreadyAnswered", "closed", "refused"] as const).forEach((kind) => assert.equal(foot({ attempt: tried(kind) }).buttons, null, kind));
  assert.equal(foot({}, { kind: "terminal", reason: "waitEnded" }).buttons, null);
  assert.equal(foot({}, { kind: "sent", decision: "allow", atMilliseconds: now }).buttons, null);
  assert.equal(foot({ attempt: tried("lost", { request: "zero" }) }).buttons, "on");
});

test("after a click the box says only what the server said", () => {
  const sent = { kind: "sent", decision: "allow", atMilliseconds: now } as const;
  assert.equal(foot({ attempt: tried("sent") }, sent).text, "Allowing…");
  assert.equal(foot({}, sent).text, "This request was already answered: allowed.");
  assert.match(foot({ attempt: tried("sent"), now: now + 10_000 }, sent).text, /^Your answer was sent, but Claude Code didn't confirm it\./);
  assert.match(foot({ attempt: tried("lost") }).text, /^The server didn't answer/);
  assert.deepEqual(foot({ attempt: tried("mayAnswerAgain") }), { text: "Your answer may not have arrived. Answer again, or look at the terminal.", isWarning: true, buttons: "on" });
  assert.deepEqual(foot({ attempt: opposite }, sent), { text: "Your answer wasn't used. This request was already answered: allowed.", isWarning: true, buttons: null });
});

test("a request that ended says how, and never that nothing was sent when that isn't known", () => {
  assert.deepEqual([plain(ended("allowed").text), plain(ended("denied").text)], ["You allowed this command at 1:20 PM.", "You denied this command at 1:20 PM."]);
  assert.equal(ended("answeredInTerminal", null, { hasNext: true }).text, "Answered in the terminal. There is a new request below.");
  assert.match(ended("notKnown").text, /Nothing was sent from here/);
  assert.doesNotMatch(ended("notKnown", null, { watched: null }).text, /Nothing was sent/);
  assert.doesNotMatch(ended("notKnown", null, { watched: { request: "one", wasSent: true } }).text, /Nothing was sent/);
  assert.match(ended("notKnown", tried("sent")).text, /^Your answer was sent, but/);
  assert.match(ended("notKnown", tried("lost")).text, /^The server didn't answer/);
  assert.equal(ended("answeredInTerminal", tried("closed")).text, "Your answer wasn't sent. Answered in the terminal.");
  assert.equal(ended("allowed", opposite).text, "Your answer wasn't used. This request was already answered: allowed.");
});

test("each request that only the terminal answers has its reason", () => {
  const of = (reason: Extract<OpenPermission["answer"], { readonly kind: "terminal" }>["reason"], tool: string | null = null) => onlyTerminal("Walter", open({ kind: "terminal", reason }, { tool }));
  assert.deepEqual(of("notACommand", "Edit"), { title: "Walter asks for a permission", text: "It is about: Edit. This page can only answer commands." });
  assert.equal(of("subagent")?.title, "A subagent of Walter asks for a permission");
  assert.deepEqual([of("notProved")?.title, of("anotherRequest")?.title], ["Walter asks for a permission", "Walter asks for a permission"]);
  assert.deepEqual([of("waitEnded"), onlyTerminal("Walter", open())], [null, null]);
  assert.deepEqual([askedText(open()), askedText(open({ kind: "terminal", reason: "notProved" })), askedText(open({ kind: "terminal", reason: "notACommand" }, { asks: "other" }))], ["Asks to run a command", "Asks for a permission", "Asks for a permission"]);
});

test("what is different about the run is said, and nothing when nothing is", () => {
  const content: PermissionContent = { request: "one", input: "", command: "ls", folder: "/t", description: null, isInBackground: false, isOutsideSandbox: false, timeLimitMilliseconds: null };
  assert.deepEqual(runLines(content), []);
  assert.deepEqual(runLines({ ...content, isInBackground: true, isOutsideSandbox: true }).map(({ kind }) => kind), ["strong", "warning"]);
  const limit = (timeLimitMilliseconds: number) => runLines({ ...content, timeLimitMilliseconds })[0]?.text;
  assert.deepEqual([limit(600_000), limit(90_000), limit(150_000)], ["Stops after 10 minutes, if it hasn't ended.", "Stops after 90 seconds, if it hasn't ended.", "Stops after 2 minutes and 30 seconds, if it hasn't ended."]);
});

test("a bot that can't be answered here says why, and only when it runs Claude Code", () => {
  assert.match(offText({ place: "off" }, "claude") ?? "", /is off/);
  assert.match(offText({ place: "afterReopening" }, "claude") ?? "", /next time/);
  assert.match(offText({ place: "ownSettings" }, "claude") ?? "", /--settings/);
  assert.deepEqual([offText({ place: "off" }, "droid"), offText({ place: "here" }, "claude")], [null, null]);
});
