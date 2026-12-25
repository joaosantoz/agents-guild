import assert from "node:assert/strict";
import { setImmediate as settled } from "node:timers/promises";
import test from "node:test";
import type { AnsweredPermission, OpenPermission, PermissionContent, PermissionDecision } from "../contract/permission.ts";
import { answersAfter, createPermissionModel, longestAnswer } from "../web/permissions/model.ts";
import type { Sent } from "../web/team/requests.ts";

const openOf = (request: string, changes: Partial<OpenPermission> = {}): OpenPermission => ({ request, askedAtMilliseconds: 0, asks: "command", tool: null, answer: { kind: "here" }, ...changes });
const contentOf = (request: string): PermissionContent => ({ request, input: `input of ${request}`, command: `touch ${request}`, folder: "/t", description: null, isInBackground: false, isOutsideSandbox: false, timeLimitMilliseconds: null });
const refused = (code: string): Sent<never> => ({ kind: "refused", refusal: { code, message: code, address: null } });
const done = <Answer>(answer: Answer): Sent<Answer> => ({ kind: "done", answer });

function world() {
  const clock = { now: 0 };
  const waits = new Map<object, { readonly at: number; readonly run: () => void }>();
  const sent: { readonly request: string; readonly input: string; readonly decision: PermissionDecision; readonly reply: (answer: Sent<AnsweredPermission>) => void }[] = [];
  const reads = { answer: async (request: string): Promise<Sent<PermissionContent>> => done(contentOf(request)) };
  const model = createPermissionModel({
    now: () => clock.now,
    box: (value) => ({ value }),
    after: (milliseconds, run) => {
      const key = {};
      waits.set(key, { at: clock.now + milliseconds, run });
      return () => void waits.delete(key);
    },
    requests: {
      read: (request) => reads.answer(request),
      answer: ({ request, input }, decision) => new Promise((reply) => void sent.push({ request, input, decision, reply })),
    },
  });
  const pass = async (milliseconds: number) => {
    clock.now += milliseconds;
    [...waits].filter(([, { at }]) => at <= clock.now).forEach(([key, { run }]) => waits.delete(key) && run());
    await settled();
  };
  const show = async (request: string) => {
    model.follow(openOf(request));
    await settled();
    model.readToEnd(request);
    await pass(answersAfter);
  };
  return { model, sent, reads, pass, show, kind: () => model.attempt.value?.kind ?? null };
}

test("a press sends the request and the exact input of the screen, once", async () => {
  const { model, sent, show, kind } = world();
  await show("one");
  void model.answer("one", "allow");
  void model.answer("one", "allow");
  void model.answer("one", "deny");
  assert.deepEqual(sent.map(({ reply: _reply, ...rest }) => rest), [{ request: "one", input: "input of one", decision: "allow" }]);
  assert.equal(kind(), "sending");
  sent[0]?.reply(done({ kind: "sent" }));
  await settled();
  assert.equal(kind(), "sent");
  void model.answer("one", "deny");
  assert.equal(sent.length, 1);
});

test("nothing is sent before the end was read, in the first half second, or when only the terminal answers", async () => {
  const { model, sent, show, pass } = world();
  model.follow(openOf("one"));
  void model.answer("one", "allow");
  await settled();
  await pass(answersAfter);
  void model.answer("one", "allow");
  model.readToEnd("one");
  model.follow(openOf("one", { answer: { kind: "terminal", reason: "waitEnded" } }));
  void model.answer("one", "allow");
  model.follow(openOf("two"));
  await settled();
  model.readToEnd("two");
  void model.answer("two", "allow");
  assert.equal(sent.length, 0);
  await show("two");
  void model.answer("two", "allow");
  assert.equal(sent.length, 1);
});

test("a press for one request never answers the one that took its place, nor a text that came late", async () => {
  const { model, sent, reads, show, pass } = world();
  const late = Promise.withResolvers<Sent<PermissionContent>>();
  reads.answer = (request) => (request === "one" ? late.promise : Promise.resolve(done(contentOf(request))));
  model.follow(openOf("one"));
  await show("two");
  late.resolve(done(contentOf("one")));
  await pass(answersAfter);
  assert.equal(model.reading.value?.content?.command, "touch two");
  void model.answer("one", "allow");
  assert.equal(sent.length, 0);
});

test("a click that never arrived gives the buttons back only after the server says that the request waits", async () => {
  const { model, sent, reads, show, pass, kind } = world();
  await show("one");
  reads.answer = async () => refused("no_answer");
  void model.answer("one", "allow");
  sent[0]?.reply(refused("no_answer"));
  await settled();
  assert.deepEqual([kind(), model.canAnswer("one")], ["lost", false]);
  await pass(2000);
  assert.equal(kind(), "lost");
  reads.answer = async (request) => done(contentOf(request));
  await pass(2000);
  assert.deepEqual([kind(), model.canAnswer("one"), sent.length], ["mayAnswerAgain", true, 1]);
});

test("a click that fails at once doesn't turn the buttons off again when its ten seconds end", async () => {
  const { model, sent, reads, show, pass, kind } = world();
  await show("one");
  void model.answer("one", "allow");
  sent[0]?.reply(refused("no_answer"));
  await settled();
  assert.equal(kind(), "mayAnswerAgain");
  const again: string[] = [];
  reads.answer = async (request) => {
    again.push(request);
    return refused("no_answer");
  };
  await pass(longestAnswer + 1000);
  assert.deepEqual([kind(), model.canAnswer("one"), again], ["mayAnswerAgain", true, []]);
});

test("a click whose answer was lost, and the opposite one after it, show the decision that counted", async () => {
  const { model, sent, show, pass, kind } = world();
  await show("one");
  void model.answer("one", "allow");
  await pass(longestAnswer);
  assert.equal(kind(), "mayAnswerAgain");
  void model.answer("one", "deny");
  assert.deepEqual(sent.map(({ decision }) => decision), ["allow", "deny"]);
  sent[0]?.reply(done({ kind: "sent" }));
  await settled();
  assert.equal(kind(), "sending");
  sent[1]?.reply(done({ kind: "alreadyAnswered", decision: "allow" }));
  await settled();
  assert.deepEqual([kind(), model.attempt.value?.decision, model.attempt.value?.counted], ["alreadyAnswered", "deny", "allow"]);
});

test("an answer that comes after ten seconds still says what happened", async () => {
  const { model, sent, reads, show, pass, kind } = world();
  await show("one");
  reads.answer = async () => refused("permission_closed");
  void model.answer("one", "deny");
  await pass(longestAnswer);
  assert.equal(kind(), "lost");
  sent[0]?.reply(done({ kind: "sent" }));
  await settled();
  await pass(longestAnswer);
  assert.equal(kind(), "sent");
});

test("a conversation out of the page asks nothing about a lost click until it comes back", async () => {
  const { model, sent, reads, show, pass, kind } = world();
  await show("one");
  let asked = 0;
  reads.answer = async () => {
    asked += 1;
    return refused("no_answer");
  };
  void model.answer("one", "allow");
  sent[0]?.reply(refused("no_answer"));
  await settled();
  model.rest();
  await pass(longestAnswer);
  assert.deepEqual([kind(), asked], ["lost", 1]);
  reads.answer = async (request) => done(contentOf(request));
  model.wake();
  await settled();
  assert.equal(kind(), "mayAnswerAgain");
});

test("a question about a lost click that ends out of the page isn't asked again there", async () => {
  const { model, sent, reads, show, pass, kind } = world();
  await show("one");
  let asked = 0;
  const ends: (() => void)[] = [];
  reads.answer = () => {
    asked += 1;
    return new Promise((resolve) => ends.push(() => resolve(refused("no_answer"))));
  };
  void model.answer("one", "allow");
  sent[0]?.reply(refused("no_answer"));
  await settled();
  model.rest();
  ends[0]?.();
  await settled();
  await pass(longestAnswer);
  assert.deepEqual([kind(), asked], ["lost", 1]);
});

test("the command leaves the memory with the conversation and with the next request", async () => {
  const { model, show } = world();
  const shown = () => model.reading.value?.content?.command ?? null;
  await show("one");
  model.follow(openOf("two", { answer: { kind: "terminal", reason: "tooLong" } }));
  assert.equal(shown(), null);
  await show("three");
  model.follow(null);
  assert.equal(shown(), null);
  await show("four");
  void model.answer("four", "allow");
  model.follow(null);
  assert.equal(shown(), "touch four");
  model.forget();
  assert.deepEqual([model.reading.value, model.attempt.value], [null, null]);
  await show("five");
  model.stop();
  assert.deepEqual([model.reading.value, model.attempt.value], [null, null]);
});
