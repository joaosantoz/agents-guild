import assert from "node:assert/strict";
import test from "node:test";
import type { ClosedQuestion, OpenQuestion, QuestionPart } from "../contract/question.ts";
import type { Attempt, Ended } from "../web/questions/model.ts";
import { footOf, hiddenText, howToAnswer, isTooLong, justAnswered, noticeOf, offText, pastOf, shownText } from "../web/questions/text.ts";

const now = new Date(2026, 11, 26, 14, 26).getTime();
const plain = (text: string | undefined) => text?.replaceAll(/\s/g, " ");
const part: QuestionPart = { question: "Which list?", header: "List", options: [{ label: "Keep the oldest", description: "" }, { label: "Delete all", description: "" }], acceptsSeveral: false };
const open = (answer: OpenQuestion["answer"] = { kind: "here" }): OpenQuestion => ({ request: "one", askedAtMilliseconds: 0, parts: 1, answer });
const tried = (kind: "sending" | "sent" | "lost" | "closed"): Attempt => ({ kind, atMilliseconds: now });
const already = (from: "page" | "terminal", answer: string | null = "Keep the oldest"): Attempt => ({ kind: "alreadyAnswered", given: { kind: "alreadyAnswered", from, answers: answer === null ? [] : [{ question: part.question, answer }] }, atMilliseconds: now });
const foot = (attempt: Attempt | null, answer?: OpenQuestion["answer"], changes: object = {}) => footOf(open(answer), { attempt, isConnected: true, now, ...changes });
const ended = (attempt: Attempt | null, text: string | null = null): Ended => ({ request: "one", parts: [part], choices: [{ options: text === null ? [0] : [], text }], attempt, askedAtMilliseconds: 0, atMilliseconds: now, earlier: [] });
const closed = (how: ClosedQuestion["how"]): ClosedQuestion => ({ request: "one", closedAtMilliseconds: now, how });
const notice = (attempt: Attempt | null, how: ClosedQuestion["how"], { text = null, hasNext = false }: { readonly text?: string | null; readonly hasNext?: boolean } = {}) => noticeOf(ended(attempt, text), { last: closed(how), hasNext, now });

const by = (from: "page" | "terminal", answer: string | null) => plain(pastOf(from, [{ question: "a", answer }], now, now).by);

const notConfirmed = "Your answer was sent, but Claude Code didn't confirm it. Look at the terminal.";
const noAnswer = "The server didn't answer, so the app doesn't know if your answer arrived. Look at the terminal.";

test("the options work only with a connection, before an answer, and while the page can answer", () => {
  assert.deepEqual(foot(null), { text: "", isWarning: false, isLocked: false });
  assert.deepEqual(foot(null, undefined, { isConnected: false }), { text: "No connection. Your answer can't be sent now.", isWarning: true, isLocked: true });
  assert.deepEqual(foot(null, { kind: "waitEnded" }), { text: "The time to answer here ended. Answer in the terminal.", isWarning: true, isLocked: true });
  assert.deepEqual(foot({ kind: "refused", message: "No.", atMilliseconds: now }), { text: "Not sent. No.", isWarning: true, isLocked: false });
});

test("an answer that was sent is confirmed only by the conversation, and after 10 seconds the terminal knows", () => {
  const sent = { kind: "sent", atMilliseconds: now } as const;
  for (const attempt of [null, tried("sent"), tried("lost"), tried("sending")]) assert.deepEqual(foot(attempt, sent), { text: "Sending…", isWarning: false, isLocked: true });
  assert.deepEqual(foot(tried("sent"), sent, { now: now + 10_000 }), { text: notConfirmed, isWarning: true, isLocked: true });
  assert.equal(foot(tried("sent"), undefined, { now: now + 10_000 }).text, notConfirmed);
  assert.deepEqual(foot(tried("lost")), { text: noAnswer, isWarning: true, isLocked: true });
});

test("an answer that wasn't used says which one counts, when the server knows it", () => {
  assert.equal(foot(already("terminal")).text, "Your answer wasn't sent. This question was already answered in the terminal: Keep the oldest.");
  assert.equal(foot(already("page")).text, "Your answer wasn't sent. This question was already answered: Keep the oldest.");
  assert.equal(foot(already("terminal", null)).text, "Your answer wasn't sent. This question was already answered in the terminal.");
});

test("a question that left says only what the conversation doesn't", () => {
  assert.equal(notice(tried("sent"), "answeredHere"), null);
  assert.equal(notice(null, "answeredInTerminal"), null);
  assert.equal(notice(null, "notKnown"), null);
  assert.equal(notice(tried("sent"), "answeredInTerminal")?.text, "Your answer wasn't used. This question was already answered in the terminal.");
  assert.deepEqual(notice(tried("sent"), "notKnown"), { text: notConfirmed, hasTerminal: true, unsent: "" });
  assert.deepEqual(notice(tried("lost"), "notKnown"), { text: noAnswer, hasTerminal: true, unsent: "" });
  assert.equal(notice(tried("closed"), "notKnown")?.text, "Your answer wasn't sent. This question isn't open anymore.");
  assert.equal(notice(tried("closed"), "notKnown", { hasNext: true })?.text, "Your answer wasn't sent. The question changed.");
});

test("a text that was written and not sent is never lost", () => {
  for (const how of ["answeredHere", "answeredInTerminal", "notKnown"] as const) assert.equal(notice(null, how, { text: "the blue one" })?.unsent, "the blue one", how);
  assert.equal(notice(null, "notKnown", { text: "   " }), null);
  const earlier = { ...ended(tried("sent")), earlier: [{ request: "zero", text: "the old one" }] };
  assert.equal(noticeOf(earlier, { last: closed("answeredHere"), hasNext: false, now })?.unsent, "the old one");
});

test("a question that left without a word of the server can come back, so the page waits before it says anything", () => {
  const left = ended(null, "the blue one");
  assert.equal(noticeOf(left, { last: null, hasNext: false, now }), null);
  assert.equal(noticeOf(left, { last: null, hasNext: false, now: now + 10_000 })?.unsent, "the blue one");
});

test("the box closes around the answer only when the conversation has the one of this page", () => {
  assert.deepEqual({ ...justAnswered(ended(tried("sent")), closed("answeredHere"), now), by: null }, { parts: [{ question: "Which list?", answers: ["Keep the oldest"] }], by: null });
  assert.equal(plain(justAnswered(ended(tried("sent")), closed("answeredHere"), now)?.by), "You answered at 14:26");
  assert.equal(justAnswered(ended(tried("lost")), closed("answeredHere"), now), null);
  assert.equal(justAnswered(ended(null), closed("answeredHere"), now), null);
  assert.equal(justAnswered(ended(tried("sent")), closed("notKnown"), now), null);
  assert.equal(justAnswered(ended(tried("sent")), { ...closed("answeredHere"), request: "two" }, now), null);
});

test("an answer of the conversation says where it came from", () => {
  assert.deepEqual([by("page", "x"), by("terminal", "x"), by("terminal", null)], ["You answered at 14:26", "Answered in the terminal at 14:26", "Closed without an answer at 14:26"]);
});

test("a text keeps its lines and its signs, and what can't be seen is marked and counted", () => {
  assert.deepEqual(shownText("<b>one</b>\n\u0430 two"), [{ kind: "text", text: "<b>one</b>" }, { kind: "text", text: "\n" }, { kind: "text", text: "\u0430 two" }]);
  assert.deepEqual(shownText("a\u202Eb").map(({ kind }) => kind), ["text", "hidden", "text"]);
  assert.equal(hiddenText(part), "");
  assert.equal(hiddenText({ ...part, question: "a\u202Eb", options: [{ label: "c", description: "\u200B" }] }), "2 hidden characters are marked above.");
  assert.ok(isTooLong([{ ...part, question: "\u202E".repeat(501) }]) && !isTooLong([part]));
});

test("the box says how to answer, and how to turn the answers on", () => {
  assert.deepEqual([howToAnswer(part, true), howToAnswer(part, false), howToAnswer({ ...part, acceptsSeveral: true }, true)], ["Choose one. It is sent at once.", "Choose one.", "Choose one or more."]);
  assert.match(offText({ place: "off" }) ?? "", /README says how to turn it on/);
  assert.match(offText({ place: "afterReopening" }) ?? "", /turn this bot off and on again/);
  assert.match(offText({ place: "ownSettings" }) ?? "", /own --settings/);
  assert.deepEqual([offText({ place: "here" }), offText({ place: "agentCannot" })], [null, null]);
});
