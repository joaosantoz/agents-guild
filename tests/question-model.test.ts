import assert from "node:assert/strict";
import { setImmediate as settled } from "node:timers/promises";
import test from "node:test";
import type { AnsweredQuestion, OpenQuestion, PartAnswer, QuestionContent, QuestionPart } from "../contract/question.ts";
import { answersOf, chosen, emptyChoice, optionOf, withField, withText, written } from "../web/questions/choices.ts";
import { createQuestionModel, longestAnswer } from "../web/questions/model.ts";
import { answersAfter, counts } from "../web/questions/presses.ts";
import type { Sent } from "../web/team/requests.ts";

const partOf = (question: string, acceptsSeveral = false): QuestionPart => ({ question, header: question, options: ["red", "blue", "green"].map((label) => ({ label, description: "" })), acceptsSeveral });
const openOf = (request: string, answer: OpenQuestion["answer"] = { kind: "here" }): OpenQuestion => ({ request, askedAtMilliseconds: 0, parts: 1, answer });
const refused = (code: string): Sent<never> => ({ kind: "refused", refusal: { code, message: code, address: null } });
const done = <Answer>(answer: Answer): Sent<Answer> => ({ kind: "done", answer });

function world(...parts: readonly QuestionPart[]) {
  const clock = { now: 1000 };
  const waits = new Map<object, { readonly at: number; readonly run: () => void }>();
  const sent: { readonly request: string; readonly input: string; readonly answers: readonly PartAnswer[]; readonly reply: (answer: Sent<AnsweredQuestion>) => void }[] = [];
  const reads = { answer: async (request: string): Promise<Sent<QuestionContent>> => done({ request, input: `input of ${request}`, parts }) };
  const model = createQuestionModel({
    now: () => clock.now,
    cell: (value) => ({ value }),
    after: (milliseconds, run) => {
      const key = {};
      waits.set(key, { at: clock.now + milliseconds, run });
      return () => void waits.delete(key);
    },
    requests: {
      read: (request) => reads.answer(request),
      answer: ({ request, input }, answers) => new Promise((reply) => void sent.push({ request, input, answers, reply })),
    },
  });
  const pass = (milliseconds: number) => {
    clock.now += milliseconds;
    [...waits].filter(([, { at }]) => at <= clock.now).forEach(([key, { run }]) => waits.delete(key) && run());
  };
  const show = async (request: string) => {
    model.follow({ open: openOf(request), last: null });
    await settled();
  };
  const pick = (request: string, part: number, option: number) => model.change(request, part, (choice, asked) => chosen(choice, option, asked));
  return { model, sent, reads, pass, show, pick, kind: () => model.attempt.value?.kind ?? null };
}

test("an answer goes once, with the exact input and the label of the option", async () => {
  const { model, sent, show, pick, kind } = world(partOf("Which?"));
  await show("one");
  pick("one", 0, 1);
  void model.send("one");
  void model.send("one");
  pick("one", 0, 2);
  assert.deepEqual(sent.map(({ reply: _reply, ...rest }) => rest), [{ request: "one", input: "input of one", answers: [{ question: "Which?", options: ["blue"], text: null }] }]);
  sent[0]?.reply(done({ kind: "sent" }));
  await settled();
  assert.equal(kind(), "sent");
  void model.send("one");
  assert.equal(sent.length, 1);
});

test("nothing leaves while a part has no answer, for another question, or when only the terminal answers", async () => {
  const { model, sent, show, pick } = world(partOf("Which?"), partOf("When?"));
  await show("one");
  pick("one", 0, 1);
  void model.send("one");
  pick("one", 1, 1);
  void model.send("two");
  model.follow({ open: openOf("one", { kind: "waitEnded" }), last: null });
  void model.send("one");
  model.follow({ open: openOf("one", { kind: "sent", atMilliseconds: 1 }), last: null });
  void model.send("one");
  assert.equal(sent.length, 0);
  model.follow({ open: openOf("one"), last: null });
  void model.send("one");
  assert.equal(sent.length, 1);
});

test("an answer without a reply is lost and never goes twice, and a late reply still says what happened", async () => {
  const { model, sent, show, pick, pass, kind } = world(partOf("Which?"));
  await show("one");
  pick("one", 0, 0);
  void model.send("one");
  pass(longestAnswer);
  assert.equal(kind(), "lost");
  void model.send("one");
  assert.equal(sent.length, 1);
  sent[0]?.reply(done({ kind: "sent" }));
  await settled();
  assert.equal(kind(), "sent");
});

test("what the server refused can be sent again, and a lost connection can't", async () => {
  const { model, sent, show, pick, kind } = world(partOf("Which?"));
  await show("one");
  pick("one", 0, 0);
  void model.send("one");
  sent[0]?.reply(refused("question_not_answered"));
  await settled();
  assert.equal(kind(), "refused");
  void model.send("one");
  sent[1]?.reply(refused("no_answer"));
  await settled();
  assert.equal(kind(), "lost");
  void model.send("one");
  assert.equal(sent.length, 2);
});

test("a question that changed is read again, with nothing chosen", async () => {
  const { model, sent, show, pick, kind } = world(partOf("Which?"));
  await show("one");
  pick("one", 0, 0);
  void model.send("one");
  sent[0]?.reply(refused("question_changed"));
  await settled();
  assert.deepEqual([kind(), model.wasChanged.value, model.draft.value.choices], [null, true, [emptyChoice]]);
});

test("the choices stay while the question is open, and never go to another one", async () => {
  const { model, show, pick } = world(partOf("Which?"), partOf("When?"));
  await show("one");
  pick("one", 0, 1);
  model.change("one", 1, (choice) => written(choice, "at noon"));
  await show("one");
  assert.deepEqual(model.draft.value.choices, [{ options: [1], text: null }, { options: [], text: "at noon" }]);
  await show("two");
  assert.deepEqual(model.draft.value.choices, [emptyChoice, emptyChoice]);
  assert.deepEqual([model.ended.value?.request, model.ended.value?.choices[1]?.text], ["one", "at noon"]);
  pick("one", 0, 1);
  assert.deepEqual(model.draft.value.choices, [emptyChoice, emptyChoice]);
});

test("a reply that arrives after the question left belongs to it, and not to the next one", async () => {
  const { model, sent, show, pick, kind } = world(partOf("Which?"));
  await show("one");
  pick("one", 0, 0);
  void model.send("one");
  await show("two");
  sent[0]?.reply(done({ kind: "closed" }));
  await settled();
  assert.deepEqual([kind(), model.ended.value?.attempt?.kind], [null, "closed"]);
});

test("a text of a question that already left is never shown", async () => {
  const { model, reads, show } = world(partOf("Which?"));
  const late = Promise.withResolvers<Sent<QuestionContent>>();
  reads.answer = () => late.promise;
  await show("one");
  model.follow({ open: null, last: null });
  late.resolve(done({ request: "one", input: "", parts: [partOf("Which?")] }));
  await settled();
  assert.equal(model.reading.value, null);
});

test("after the last part comes the one without an answer, and then the end", async () => {
  const { model, show, pick } = world(partOf("a"), partOf("b"), partOf("c"));
  await show("one");
  model.goTo("one", 3);
  assert.equal(model.draft.value.at, 0);
  model.goTo("one", 2);
  pick("one", 2, 0);
  model.goOn("one");
  assert.equal(model.draft.value.at, 0);
  pick("one", 0, 0);
  model.goOn("one");
  assert.equal(model.draft.value.at, 1);
  pick("one", 1, 0);
  model.goTo("one", 2);
  model.goOn("one");
  assert.equal(model.draft.value.at, 3);
});

test("one answer is an option or a text, and several can be both", () => {
  const [one, several] = [partOf("a"), partOf("b", true)];
  assert.deepEqual(chosen(written(emptyChoice, "x"), 1, one), { options: [1], text: null, kept: "x" });
  assert.deepEqual(withField({ options: [1], text: null }, one), { options: [], text: "" });
  const both = written(withField(chosen(chosen(emptyChoice, 2, several), 0, several), several), " x ");
  assert.deepEqual(answersOf([several], [both]), [{ question: "b", options: ["red", "green"], text: "x" }]);
  assert.deepEqual(chosen(both, 2, several).options, [0]);
  assert.equal(answersOf([several], [written(emptyChoice, "  ")]), null);
  assert.equal(withField(both, several), both);
  assert.equal(withField(written(emptyChoice, " "), one).text, null);
  assert.equal(withField(chosen(written(emptyChoice, "long text"), 1, one), one).text, "long text");
});

test("a letter leads to its option", () => {
  assert.deepEqual(["a", "C", "h", "i", "", "Tab"].map(optionOf), [0, 2, 7, -1, -1, -1]);
});

test("a press doesn't count when the box has just appeared, as the second of two clicks in the next part, or at the end of a selection", () => {
  const press = { shownAt: 0, partAt: 0, now: answersAfter, firstClickAt: answersAfter, clicks: 1, moved: 0, hasSelection: false };
  assert.ok(counts(press));
  assert.ok(!counts({ ...press, now: answersAfter - 1 }));
  assert.ok(!counts({ ...press, now: 5000, firstClickAt: 900, partAt: 900, clicks: 2 }), "it began in the part before");
  assert.ok(counts({ ...press, now: 1000, firstClickAt: 950, partAt: 900, clicks: 2 }));
  assert.ok(counts({ ...press, now: 1000, partAt: 900 }));
  assert.ok(!counts({ ...press, hasSelection: true, moved: 30 }));
  assert.ok(counts({ ...press, hasSelection: true }), "a selection from before");
  assert.ok(counts({ ...press, moved: 30 }));
  assert.ok(counts({ ...press, hasSelection: true, moved: 30, clicks: 0 }));
});

test("a text that wasn't sent goes after what the message already has", () => {
  assert.deepEqual([withText("", "x"), withText("  ", "x"), withText("one", "x")], ["x", "x", "one\n\nx"]);
});

test("a question that comes back has its choices, and an answer that was lost still can't go twice", async () => {
  const { model, sent, show, pick, pass, kind } = world(partOf("Which?"));
  await show("one");
  pick("one", 0, 1);
  void model.send("one");
  model.follow({ open: null, last: null });
  pass(longestAnswer);
  await show("two");
  await show("one");
  assert.deepEqual([kind(), model.draft.value.choices], ["lost", [{ options: [1], text: null }]]);
  void model.send("one");
  assert.equal(sent.length, 1);
});

test("the text of a question stays after the next one ends, until its question comes back", async () => {
  const { model, show } = world(partOf("Which?"));
  await show("one");
  model.change("one", 0, (choice) => written(choice, "the old one"));
  await show("two");
  await show("three");
  assert.deepEqual(model.ended.value?.earlier, [{ request: "one", text: "the old one" }]);
  await show("one");
  assert.deepEqual([model.ended.value?.earlier, model.draft.value.choices[0]?.text], [[], "the old one"]);
});
