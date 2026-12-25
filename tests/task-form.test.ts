import assert from "node:assert/strict";
import test from "node:test";
import { attemptOf, createSender, type Attempt } from "../web/tasks/attempt.ts";
import { basePath, placeLabel, placesFor } from "../web/tasks/places.ts";

const fields = { machine: null, repository: "example", baseReference: "main", branch: "a", agent: "droid", prompt: "Example" };
const started = { address: "t1", worktreePath: "/trees/a" };
const failure = { error: { code: "task_failed", message: "Example" } };
const doubt = { error: { ...failure.error, worktreePath: "/trees/a", isUnconfirmed: true as const } };
const answerWith = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

function form() {
  let count = 0;
  const bodies: unknown[] = [];
  const attempts: Attempt[] = [];
  const replies: (() => Promise<Response>)[] = [];
  const sender = createSender((_path, body) => (bodies.push(body), replies.shift()?.() ?? assert.fail("no answer")), () => `id-${(count += 1)}`, (attempt) => void attempts.push(attempt));
  return { sender, bodies, replies, last: () => attempts.at(-1), ids: () => bodies.map((body) => (body as { readonly id: string }).id) };
}

test("a double click sends once, and a task that started isn't sent again", async () => {
  const { sender, replies, bodies, last } = form();
  replies.push(answerWith(201, started));
  await Promise.all([sender.send(fields), sender.send(fields)]);
  await sender.send(fields);
  assert.deepEqual([bodies, last()], [[{ id: "id-1", ...fields }], { kind: "started", ...started }]);
});

test("after a certain error the next request has another id", async () => {
  const { sender, replies, last, ids } = form();
  replies.push(answerWith(409, failure), answerWith(201, started));
  await sender.send(fields);
  assert.deepEqual(last(), { kind: "failed", message: "Example", worktreePath: null });
  await sender.send({ ...fields, branch: "b" });
  assert.deepEqual(ids(), ["id-1", "id-2"]);
});

test("a doubt isn't sent again, and only another task gets another id", async () => {
  const { sender, replies, last, ids } = form();
  replies.push(answerWith(502, doubt), answerWith(201, started));
  await sender.send(fields);
  assert.deepEqual(last(), { kind: "unconfirmed", message: "Example", worktreePath: "/trees/a", canAskAgain: false });
  await sender.send(fields);
  assert.equal(ids().length, 1);
  sender.another();
  await sender.send(fields);
  assert.deepEqual(ids(), ["id-1", "id-2"]);
});

test("without an answer, asking again sends the same id and the same content", async () => {
  const { sender, replies, bodies, last } = form();
  replies.push(() => Promise.reject(new Error("example")), async () => new Response("not JSON"), answerWith(201, started));
  await sender.send(fields);
  assert.ok(last()?.kind === "unconfirmed");
  await sender.send({ ...fields, machine: "other" });
  await sender.send(fields);
  assert.deepEqual([bodies[1], bodies[2], last()?.kind], [bodies[0], bodies[0], "started"]);
});

test("an error of the server, or a refused token after a lost answer, is a doubt", () => {
  assert.equal(attemptOf(500, failure, false).kind, "unconfirmed");
  assert.equal(attemptOf(401, failure, false).kind, "failed");
  assert.equal(attemptOf(401, failure, true).kind, "unconfirmed");
  assert.equal(attemptOf(200, {}, false).kind, "unconfirmed");
});

test("the form offers the workspaces that accept tasks, or this computer", () => {
  const workspace = { name: "example", machine: "coder.example", template: "", state: "running", acceptsTasks: true, deletionAtMilliseconds: null, problem: null, mayBeWorking: [] } as const;
  const options = { runsOnThisComputer: false, repositories: [], agents: [] };
  assert.deepEqual(placesFor(options, [workspace, { ...workspace, name: "stopped", acceptsTasks: false }]), [{ machine: "coder.example", name: "example" }]);
  assert.deepEqual(placesFor({ ...options, runsOnThisComputer: true }, []), [{ machine: null, name: "This computer" }]);
  assert.equal(placeLabel(options), "Workspace");
  assert.equal(placeLabel({ ...options, runsOnThisComputer: true }), "Computer");
  assert.equal(basePath("a/b", "coder.example", "origin/main"), "/api/repositories/a%2Fb/base?reference=origin%2Fmain&machine=coder.example");
  assert.equal(basePath("a", null, "main"), "/api/repositories/a/base?reference=main");
});
