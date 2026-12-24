import assert from "node:assert/strict";
import test from "node:test";
import { createEventReader } from "../server/adapters/hc/events.ts";
import { machinesOf, terminalOf } from "../server/adapters/hc/records.ts";

const record = {
  address: "example/t4", argv: ["droid", "Example task"], created_ms: 1000, cwd: "/home/me/example", foreground: { argv: ["droid"], cwd: "/", name: "droid", pid: 7 }, keep: false,
  labels: { where: "example / 1" }, name: "example", pid: 7, reported: true, state: "live", status: { app: "droid", state: "blocked", kind: "permission", msg: "Example" }, status_ms: 2000, title: "Example", turn: 3,
};
const address = { machine: "example", terminal: "t4" };
const terminal = {
  session: { address, createdAtMilliseconds: 1000 }, isLive: true, end: null, endsWithProgram: true, isProgramRunning: true, processId: 7, name: "example", title: "Example", directory: "/home/me/example", command: ["droid", "Example task"],
  foregroundProgram: "droid", foregroundDirectory: "/", labels: { where: "example / 1" }, hasReportedStatus: true, status: { state: "blocked", program: "droid", blockedKind: "permission", message: "Example" }, statusChangedAtMilliseconds: 2000, turn: 3,
};
const event = (type: string, data: unknown, seq = 2) => ({ jsonrpc: "2.0", method: "event", params: { seq, type, terminal: "example/t4", data } });
const changeOf = (type: string, data: unknown) => createEventReader()(event(type, data));
const fieldsOf = (type: string, data: unknown) => {
  const change = changeOf(type, data);
  assert.ok(change?.kind === "updated");
  assert.deepEqual(change.address, address);
  return change.fields;
};

test("a terminal of hc is read in the words of the core", () => {
  assert.deepEqual(terminalOf(record), terminal);
});

test("a field that is missing or has another type is unknown, never false", () => {
  const { keep, pid, reported, ...older } = record;
  assert.deepEqual([keep, pid, reported], [false, 7, true]);
  [older, { ...older, keep: null, pid: "7", reported: "no" }].forEach((value) => {
    const { endsWithProgram, isProgramRunning, hasReportedStatus } = terminalOf(value) ?? {};
    assert.deepEqual([endsWithProgram, isProgramRunning, hasReportedStatus], ["unknown", "unknown", "unknown"]);
  });
  assert.equal(terminalOf({ ...record, keep: true })?.endsWithProgram, false);
  assert.equal(terminalOf({ ...record, pid: null })?.isProgramRunning, false);
});

test("a finished terminal has no foreground, and a new kind of state is unknown", () => {
  const { foreground, ...finished } = { ...record, state: "finished", status: { state: "thinking" } };
  assert.ok(foreground);
  const read = terminalOf(finished);
  assert.deepEqual([read?.isLive, read?.foregroundProgram, read?.status?.state], [false, null, "unknown"]);
});

test("a record without an address or a date is no terminal", () => {
  [null, "t4", {}, { ...record, address: "--force" }, { ...record, created_ms: null }].forEach((value) => assert.equal(terminalOf(value), null));
});

test("the first line and missed bring every terminal", () => {
  const read = createEventReader();
  assert.deepEqual(read({ seq: 41, terminals: [record, {}], channel: null }), { kind: "everything", terminals: [terminal] });
  assert.deepEqual(read({ jsonrpc: "2.0", method: "missed", params: { seq: 57, terminals: [] } }), { kind: "everything", terminals: [] });
  assert.equal(read(event("turn", { turn: 1 }, 57)), null);
  assert.ok(read(event("turn", { turn: 1 }, 58)));
});

test("created and restarted replace the terminal, and removed takes it away", () => {
  assert.deepEqual(changeOf("created", record), { kind: "replaced", terminal, isNew: true });
  assert.deepEqual(changeOf("restarted", record), { kind: "replaced", terminal });
  assert.deepEqual(changeOf("removed", {}), { kind: "removed", address });
});

test("a status without its time keeps the one from before", () => {
  const status = { state: "working", program: "droid", blockedKind: null, message: null };
  const data = { records: {}, reported: true, status: { app: "droid", state: "working" } };
  assert.deepEqual(fieldsOf("status", { ...data, status_ms: 3000 }), { hasReportedStatus: true, status, statusChangedAtMilliseconds: 3000 });
  assert.deepEqual(fieldsOf("status", data), { hasReportedStatus: true, status });
  assert.deepEqual(fieldsOf("status", { reported: true, status: null }), { hasReportedStatus: true, status: null });
});

test("each small event changes only its own field", () => {
  assert.deepEqual(fieldsOf("turn", { state: "done", turn: 4 }), { turn: 4 });
  assert.deepEqual(fieldsOf("title", { title: "Other" }), { title: "Other" });
  assert.deepEqual(fieldsOf("labels", { labels: { a: "b" } }), { labels: { a: "b" } });
  assert.deepEqual(changeOf("labels", { labels: {}, record }), { kind: "replaced", terminal });
  assert.deepEqual(fieldsOf("foreground", { argv: ["vim"], cwd: "/", name: "vim", pid: 9 }), { foregroundProgram: "vim", foregroundDirectory: "/" });
});

test("keep says if the terminal ends with its program", () => {
  assert.deepEqual(fieldsOf("keep", { keep: true }), { endsWithProgram: false });
  assert.deepEqual(fieldsOf("keep", { keep: false }), { endsWithProgram: true });
  assert.deepEqual(fieldsOf("keep", {}), { endsWithProgram: "unknown" });
});

test("lost says that no program runs, although hc sends no pid, and finished ends the terminal", () => {
  const data = { exit_code: null, finished_ms: null, reason: "signaled", signal: 9 };
  assert.deepEqual(fieldsOf("lost", data), { isProgramRunning: false, processId: null, foregroundProgram: null, foregroundDirectory: null });
  assert.deepEqual(fieldsOf("finished", data), { isLive: false, end: { reason: "unknown", exitCode: null }, isProgramRunning: false, processId: null, foregroundProgram: null, foregroundDirectory: null });
  const reasons = { exited: "exited", killed: "killed", server_stop: "serverStopped", stopped_by_restart: "serverDied", other: "unknown" };
  Object.entries(reasons).forEach(([reason, name]) => {
    assert.deepEqual(fieldsOf("finished", { exit_code: 129, reason }).end, { reason: name, exitCode: 129 });
    assert.deepEqual(terminalOf({ ...record, state: "finished", exit_code: 129, reason })?.end, { reason: name, exitCode: 129 });
  });
});

test("what isn't a change of a terminal is ignored", () => {
  ["size", "doc", "new_type", "constructor"].forEach((type) => assert.equal(changeOf(type, { cols: 80 }), null));
  [null, "text", {}, { jsonrpc: "2.0", method: "heartbeat" }, { method: "event", params: { seq: 2, type: "turn", data: { turn: 1 } } }].forEach((message) => assert.equal(createEventReader()(message), null));
});

test("the state of a machine is read, and a new one is unknown", () => {
  const machines = ["connected", "connecting", "needs_login", "unreachable", "sleeping"].map((state) => ({ name: state, state }));
  assert.deepEqual(machinesOf({ machines: [...machines, {}] }).map(({ state }) => state), ["connected", "connecting", "needsLogin", "unreachable", "unknown"]);
});
