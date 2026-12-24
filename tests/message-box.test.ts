import assert from "node:assert/strict";
import test from "node:test";
import type { AgentView } from "../contract/state.ts";
import { type Box, createBox } from "../web/messages/box.ts";

const agent: AgentView = {
  address: "vm/t1", createdAtMilliseconds: 5000, machine: "vm", isReachable: true, agent: "droid", title: "Example", hasReportedStatus: true, status: "idle", blockedKind: null, statusMessage: null,
  statusChangedAtMilliseconds: 1, noMessageBoxBecause: null, heldBecause: null, turn: 1, turnSeenInHerdr: 0, location: null, repository: null, branch: null,
};
const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

function box() {
  const requests: [string, unknown][] = [];
  const replies: (() => Promise<Response>)[] = [];
  const boxes: Box[] = [];
  let count = 0;
  const actions = createBox((path, body) => (requests.push([path, body]), replies.shift()?.() ?? assert.fail("no answer")), agent, () => `id-${(count += 1)}`, (next) => void boxes.push(next));
  return { actions, requests, replies, last: () => boxes.at(-1)?.kind };
}

test("a double click asks once, with an id", async () => {
  const { actions, requests, replies, last } = box();
  replies.push(json(200, { kind: "sent" }));
  await Promise.all([actions.send("Example"), actions.send("Example")]);
  assert.deepEqual([requests, last()], [[["/api/agents/vm%2Ft1/messages", { id: "id-1", text: "Example", createdAtMilliseconds: 5000 }]], "sent"]);
});

test("a message that waits goes once, when the agent stops and nothing holds the terminal", async () => {
  const { actions, requests, replies, last } = box();
  replies.push(json(200, { kind: "waiting" }), json(200, { kind: "sent" }));
  await actions.send("Example");
  await actions.send("Other");
  for (const changed of [{ status: "working" }, { status: "blocked" }, { status: "unknown" }, { heldBecause: "typedText" }] as const) await actions.offer({ ...agent, ...changed });
  assert.equal(requests.length, 1);
  await Promise.all([actions.offer(agent), actions.offer(agent)]);
  await actions.offer(agent);
  assert.deepEqual([requests.length, requests[1], last()], [2, requests[0], "sent"]);
});

test("a message that waits is dropped by Edit, and when its terminal is gone", async () => {
  const { actions, requests, replies, last } = box();
  replies.push(json(200, { kind: "waiting" }), json(200, { kind: "waiting" }));
  await actions.send("Example");
  actions.cancel();
  await actions.offer(agent);
  assert.deepEqual([requests.length, last()], [1, "writing"]);
  await actions.send("Example");
  await actions.offer(undefined);
  assert.deepEqual([requests.length, last()], [2, "refused"]);
});

test("after a lost answer nothing is sent again until a person releases the terminal", async () => {
  for (const lost of [() => Promise.reject(new Error("example")), json(500, {}), async () => new Response("not JSON")]) {
    const { actions, requests, replies, last } = box();
    replies.push(lost, async () => new Response(null, { status: 204 }));
    await actions.send("Example");
    await actions.offer(agent);
    await actions.send("Example");
    assert.deepEqual([requests.length, last()], [1, "unconfirmed"]);
    await actions.release();
    assert.deepEqual([requests[1], last()], [["/api/agents/vm%2Ft1/release", { createdAtMilliseconds: 5000 }], "writing"]);
  }
});

test("a release that the server didn't get keeps the message as not confirmed, and a refused request is not a doubt", async () => {
  const { actions, replies, last } = box();
  replies.push(json(500, {}), json(500, {}));
  await actions.send("Example");
  await actions.release();
  assert.equal(last(), "unconfirmed");
  const other = box();
  other.replies.push(json(401, {}));
  await other.actions.send("Example");
  assert.equal(other.last(), "refused");
});

test("Stop says what happened", async () => {
  const { actions, replies } = box();
  replies.push(json(200, { kind: "pressed" }), json(200, { kind: "refused", reason: "Example" }), json(200, { kind: "unconfirmed" }), json(500, {}));
  assert.match(await actions.stop(), /was pressed/);
  assert.equal(await actions.stop(), "Example");
  assert.match(await actions.stop(), /wasn't confirmed/);
  assert.match(await actions.stop(), /wasn't confirmed/);
});
