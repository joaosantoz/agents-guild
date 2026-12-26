import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import type { Questions } from "../server/core/team/questions.ts";
import { questionRoutes } from "../server/http/questions.ts";
import { parametersOf } from "../server/http/routes.ts";

test("the routes of a question give its text only while it is open, and take an answer whole", async () => {
  const open = randomUUID();
  const input = "the request";
  const content = { request: open, input, parts: [{ question: "Which?", header: "One", options: [{ label: "a", description: "" }], acceptsSeveral: false }] };
  const calls: unknown[] = [];
  let result: ReturnType<Questions["answer"]> = { kind: "sent" };
  const routes = questionRoutes({
    textOf: (bot, id) => (bot === 3 && id === open ? content : null),
    answer: (...given) => {
      calls.push(given);
      return result;
    },
  });
  const send = async (method: "GET" | "POST", path: string, body: unknown = null, query = "") => {
    const route = routes.find((one) => one.method === method && parametersOf(one.pattern, path)) ?? assert.fail("no route");
    const { status, body: answer } = await route.answer({ parameters: parametersOf(route.pattern, path) ?? {}, query: new URLSearchParams(query), body });
    return [status, (answer as { readonly error?: { readonly code: string } }).error?.code ?? answer];
  };
  const place = "/api/team/bots/3/question";
  assert.deepEqual(await send("GET", place, null, `request=${open}`), [200, content]);
  assert.deepEqual([await send("GET", place), await send("GET", "/api/team/bots/x/question")], [[409, "question_closed"], [404, "bot_not_found"]]);

  const part = { question: "Which?", options: ["a"], text: null };
  const answer = { request: open, input, answers: [part] };
  const wrong = [null, {}, { ...answer, request: "1" }, { ...answer, input: null }, { ...answer, answers: part }, ...[null, "a", { ...part, question: 1 }, { ...part, options: "a" }, { ...part, options: [1] }, { ...part, text: 1 }, { question: "Which?", options: ["a"] }].map((one) => ({ ...answer, answers: [part, one] }))];
  for (const body of wrong) assert.deepEqual(await send("POST", place, body), [400, "invalid_body"], JSON.stringify(body));
  assert.deepEqual(calls, []);
  assert.deepEqual(await send("POST", place, answer), [200, { kind: "sent" }]);
  assert.deepEqual(calls, [[3, open, input, [part]]]);
  for (const [given, status, body] of [
    [{ kind: "alreadyAnswered", from: "terminal", answers: [{ question: "Which?", answer: "a" }] }, 200, { kind: "alreadyAnswered", from: "terminal", answers: [{ question: "Which?", answer: "a" }] }],
    [{ kind: "closed" }, 200, { kind: "closed" }],
    [{ kind: "anotherInput" }, 409, "question_changed"],
    [{ kind: "notAnAnswer" }, 400, "question_not_answered"],
  ] as const) {
    result = given;
    assert.deepEqual(await send("POST", place, answer), [status, body]);
  }
});
