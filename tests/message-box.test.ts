import assert from "node:assert/strict";
import test from "node:test";
import type { AgentView } from "../contract/state.ts";
import { keptDraft } from "../web/drafts.ts";
import { type Box, createBox, noBoxText } from "../web/messages/box.ts";
import { memory } from "./memory-storage.ts";

const agent: AgentView = {
  address: "vm/t1", createdAtMilliseconds: 5000, machine: "vm", isReachable: true, agent: "droid", title: "Example", hasReportedStatus: true, status: "idle", blockedKind: null, statusMessage: null,
  statusChangedAtMilliseconds: 1, noMessageBoxBecause: null, heldBecause: null, turn: 1, turnSeenInHerdr: 0, location: null, repository: null, branch: null,
};
const json = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

const draftIn = (storage: Storage, changes: Partial<AgentView> = {}) => keptDraft({ kind: "terminal", ...agent, ...changes }, () => storage, () => 1, () => {});

function box(storage = memory()) {
  const requests: [string, unknown][] = [];
  const replies: (() => Promise<Response>)[] = [];
  const boxes: Box[] = [];
  let count = 0;
  const actions = createBox((path, body) => (requests.push([path, body]), replies.shift()?.() ?? assert.fail("no answer")), agent, draftIn(storage), () => `id-${(count += 1)}`, (next) => void boxes.push(next));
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

const lost = () => Promise.reject(new Error("lost"));

test("the text leaves the browser only when the server says that it was sent", async () => {
  const storage = memory();
  const kept = () => draftIn(storage).first;
  const { actions, replies, last } = box(storage);
  actions.write("Example");
  assert.deepEqual(kept(), { text: "Example", request: null });
  replies.push(json(200, { kind: "refused", reason: "Example" }), json(200, { kind: "waiting" }), json(200, { kind: "sent" }));
  await actions.send("Example");
  assert.deepEqual([last(), kept()], ["refused", { text: "Example", request: null }]);
  await actions.send("Example");
  assert.deepEqual([last(), kept()], ["waiting", { text: "Example", request: null }]);
  await actions.offer(agent);
  assert.deepEqual([last(), kept().text], ["sent", ""]);
});

test("a text whose answer was lost is in doubt after a reload, and isn't sent before the user looks", async () => {
  for (const reply of [lost, json(500, {}), json(200, { kind: "unconfirmed" })]) {
    const storage = memory();
    const before = box(storage);
    before.replies.push(reply);
    await before.actions.send("Example");
    const after = box(storage);
    assert.deepEqual([after.actions.first.kind, draftIn(storage).first.text], ["unconfirmed", "Example"]);
    await after.actions.send("Example");
    assert.equal(after.requests.length, 0);
    after.actions.write("Example, changed");
    assert.equal(box(storage).actions.first.kind, "unconfirmed");
    after.replies.push(json(200, {}));
    await after.actions.release();
    assert.deepEqual([after.last(), draftIn(storage).first], ["writing", { text: "Example, changed", request: null }]);
  }
});

test("a text that comes back never goes by itself, and never shows in another terminal", async () => {
  for (const reply of [json(200, { kind: "waiting" }), json(200, { kind: "refused", reason: "Example" }), lost]) {
    const storage = memory();
    const before = box(storage);
    before.replies.push(reply);
    await before.actions.send("Example");
    const after = box(storage);
    for (const status of ["working", "idle", "done"] as const) await after.actions.offer({ ...agent, status });
    assert.deepEqual([draftIn(storage).first.text, after.requests], ["Example", []]);
    for (const other of [{ address: "vm/t2" }, { address: "t1" }, { createdAtMilliseconds: 5001 }]) assert.equal(draftIn(storage, other).first.text, "");
  }
});

test("a late answer to a terminal that was closed and opened again doesn't touch what was written since", async () => {
  for (const kind of ["waiting", "refused"] as const) {
    const storage = memory();
    const closed = box(storage);
    const late = Promise.withResolvers<Response>();
    closed.replies.push(() => late.promise);
    const sending = closed.actions.send("Example");
    const reopened = box(storage);
    reopened.actions.write("Example, changed");
    const written = draftIn(storage).first;
    late.resolve(Response.json({ kind, reason: "Example" }));
    await sending;
    assert.deepEqual([written.text, draftIn(storage).first], ["Example, changed", written]);
  }
});

test("a tab with the same text can't send it while the send of another tab is open or in doubt", async () => {
  const storage = memory();
  box(storage).actions.write("Example");
  const [first, second, other] = [box(storage), box(storage), box(storage)];
  other.actions.write("Other");
  first.actions.write("Example");
  const key = storage.key(0) ?? assert.fail();
  first.replies.push(lost);
  await first.actions.send("Example");
  const inDoubt = { key, oldValue: null, newValue: storage.getItem(key) };
  for (const { actions } of [second, other]) {
    actions.followOtherTab({ ...inDoubt, key: "another" });
  }
  assert.equal(second.last(), undefined);
  for (const { actions } of [second, other]) actions.followOtherTab(inDoubt);
  await second.actions.send("Example");
  assert.deepEqual([second.last(), second.requests, other.last()], ["unconfirmed", [], undefined]);
  second.actions.write("Example, changed");
  assert.deepEqual(draftIn(storage).first, { text: "Example, changed", request: "id-1" });

  second.actions.write("Example");
  const before = storage.getItem(key);
  first.replies.push(json(200, {}));
  await first.actions.release();
  second.actions.followOtherTab({ key, oldValue: null, newValue: storage.getItem(key) });
  assert.equal(second.last(), "unconfirmed");
  second.actions.followOtherTab({ key, oldValue: before, newValue: storage.getItem(key) });
  assert.equal(second.last(), "writing");

  second.replies.push(json(200, { kind: "waiting" }));
  await second.actions.send("Example");
  second.actions.followOtherTab(inDoubt);
  assert.equal(second.last(), "waiting");
});

test("a page that closes while it sends leaves the text in doubt", () => {
  const storage = memory();
  const { actions, replies } = box(storage);
  replies.push(() => new Promise(() => {}));
  void actions.send("Example");
  assert.equal(box(storage).actions.first.kind, "unconfirmed");
});

test("the terminal of a bot of this team says so, and one of another server keeps its text", () => {
  const labeled = { ...agent, noMessageBoxBecause: "ownedByAnotherServer" as const };
  const bots = [{ name: "juniper", address: null }, { name: "walter", address: "vm/t1" }];
  assert.equal(noBoxText(labeled, bots), "No message box: this is the terminal of walter, a bot of this team. Write to it in its conversation.");
  assert.equal(noBoxText({ ...labeled, address: "vm/t2" }, bots), "No message box: another server owns this terminal.");
  assert.equal(noBoxText({ ...labeled, noMessageBoxBecause: "unreachable" }, bots), "No message box: the computer of this terminal isn't connected.");
  assert.equal(noBoxText(agent, bots), "");
});
