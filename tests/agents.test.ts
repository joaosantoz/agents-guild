import assert from "node:assert/strict";
import test from "node:test";
import type { AgentView } from "../contract/state.ts";
import { createDevin } from "../server/adapters/harnesses/devin/agent.ts";
import { createDroid } from "../server/adapters/harnesses/droid/agent.ts";
import { followAgents } from "../server/core/agents/live.ts";
import { applyChange, applyMachines, nothingKnown, type TerminalsState } from "../server/core/agents/state.ts";
import { agentsIn } from "../server/core/agents/view.ts";
import { parseAddress } from "../server/core/ports/address.ts";
import type { MachineLink, ReportedStatus, Terminal, TerminalChange } from "../server/core/ports/terminals.ts";

const agents = [createDroid(["droid"]), createDevin(["devin", "--"])];
const working: ReportedStatus = { state: "working", program: "droid", blockedKind: null, message: null };
const addressOf = (text: string) => parseAddress(text) ?? assert.fail(text);

function terminalAt(address: string, changes: Partial<Terminal> = {}): Terminal {
  return {
    session: { address: addressOf(address), createdAtMilliseconds: 1000 }, isLive: true, end: null, endsWithProgram: true, isProgramRunning: true, processId: 100, name: null, title: "", directory: "/", command: ["droid", "Example"],
    foregroundProgram: "droid", foregroundDirectory: "/", labels: {}, hasReportedStatus: true, status: working, statusChangedAtMilliseconds: 2000, turn: 0, ...changes,
  };
}

const everything = (...terminals: readonly Terminal[]): TerminalChange => ({ kind: "everything", terminals });
const machine = (state: MachineLink["state"]): readonly MachineLink[] => [{ name: "example", state }];
const listed = (state: TerminalsState) => agentsIn(state, agents, () => "serverStarted").map(({ address, isReachable }) => `${address} ${isReachable ? "reachable" : "unreachable"}`);
const viewOf = (changes: Partial<Terminal>, address = "t1"): AgentView | undefined => agentsIn(applyChange(nothingKnown, everything(terminalAt(address, changes))), agents, () => "serverStarted")[0];

const names = (changes: Partial<Terminal>) => agents.filter((agent) => agent.recognizes(terminalAt("t1", changes))).map(({ name }) => name);
const reason = (changes: Partial<Terminal>) => viewOf(changes)?.noMessageBoxBecause;
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("Droid and Devin receive the prompt as one last argument", () => {
  const prompt = "it's \"quoted\" $(id)\nline";
  assert.deepEqual(agents.map((agent) => agent.startCommand(prompt)), [["droid", prompt], ["devin", "--", prompt]]);
});

test("an agent is recognised by its own program or by the one in the foreground", () => {
  assert.deepEqual(names({ command: ["/usr/local/bin/droid"], foregroundProgram: null }), ["droid"]);
  assert.deepEqual(names({ command: ["/bin/bash", "-l"], foregroundProgram: "devin" }), ["devin"]);
  assert.deepEqual(names({ command: [], foregroundProgram: null }), []);
});

test("a shell is never recognised as an agent", () => {
  const shell = terminalAt("t1", { command: ["/bin/bash"], foregroundProgram: "bash" });
  assert.deepEqual([...agents, createDroid(["bash", "-lc"]), createDroid(["/bin/bash"])].filter((agent) => agent.recognizes(shell) || agent.isProgramOf(shell)), []);
  assert.equal(viewOf({ command: ["/bin/bash"], foregroundProgram: "bash", status: null }), undefined);
});

test("the title loses the prefix of its agent, and an empty one gives way to the name and the address", () => {
  assert.equal(viewOf({ title: "⛬ Example" })?.title, "Example");
  assert.equal(viewOf({ command: ["devin"], title: "devin: Example" })?.title, "Example");
  assert.equal(viewOf({ title: "⛬ ", name: "task" })?.title, "task");
  assert.equal(viewOf({})?.title, "t1");
});

test("a program with a status that isn't configured is listed by its name, without a message box", () => {
  const other = { command: ["/bin/other"], foregroundProgram: "node", status: { ...working, program: "other" } };
  assert.deepEqual([viewOf(other)?.agent, viewOf(other)?.noMessageBoxBecause], ["other", "notStartedAsAgent"]);
  assert.equal(viewOf({ ...other, status: { ...working, program: null } })?.agent, "node");
  assert.equal(viewOf({ ...other, foregroundProgram: null, status: { ...working, program: null } })?.agent, "other");
});

test("the labels and the status reach the page, and an invalid turn seen counts as none", () => {
  const labels = { where: "example / 1", "herdr.seen": "3", "guild.repository": "example", "guild.branch": "fix" };
  const view = viewOf({ labels, status: { state: "blocked", program: "droid", blockedKind: "permission", message: "Example" }, hasReportedStatus: "unknown", turn: 4 });
  assert.deepEqual(view, {
    address: "t1", createdAtMilliseconds: 1000, machine: null, isReachable: true, agent: "droid", title: "t1", hasReportedStatus: "unknown", status: "blocked", blockedKind: "permission", statusMessage: "Example",
    statusChangedAtMilliseconds: 2000, noMessageBoxBecause: null, heldBecause: "serverStarted", turn: 4, turnSeenInHerdr: 3, location: "example / 1", repository: "example", branch: "fix",
  });
  ["", "x", "-1", "1.5"].forEach((seen) => assert.equal(viewOf({ labels: { "herdr.seen": seen } })?.turnSeenInHerdr, 0));
});

test("a terminal has a message box only when every fact is known and allows it", () => {
  assert.equal(reason({}), null);
  assert.equal(reason({ command: ["/bin/sh", "start.sh"], foregroundProgram: "droid" }), "notStartedAsAgent");
  assert.equal(reason({ labels: { "guild.team": "other" } }), "ownedByAnotherServer");
  assert.equal(reason({ endsWithProgram: false }), "outlivesItsProgram");
  assert.equal(reason({ isProgramRunning: false }), "programNotRunning");
  assert.equal(reason({ endsWithProgram: "unknown" }), "unknown");
  assert.equal(reason({ isProgramRunning: "unknown" }), "unknown");
});

test("each change moves the list", () => {
  const first = applyChange(nothingKnown, everything(terminalAt("t1"), terminalAt("t2", { isLive: false })));
  assert.deepEqual(listed(first), ["t1 reachable"]);
  const added = applyChange(first, { kind: "replaced", terminal: terminalAt("t3") });
  assert.deepEqual(listed(added), ["t1 reachable", "t3 reachable"]);
  const updated = applyChange(added, { kind: "updated", address: addressOf("t1"), fields: { turn: 2, isProgramRunning: false } });
  assert.deepEqual([agentsIn(updated, agents, () => "serverStarted")[0]?.turn, agentsIn(updated, agents, () => "serverStarted")[0]?.noMessageBoxBecause], [2, "programNotRunning"]);
  assert.equal(agentsIn(updated, agents, () => "serverStarted")[0]?.statusChangedAtMilliseconds, 2000);
  assert.deepEqual(listed(applyChange(updated, { kind: "updated", address: addressOf("t1"), fields: { isLive: false } })), ["t3 reachable"]);
  assert.deepEqual(listed(applyChange(updated, { kind: "removed", address: addressOf("t3") })), ["t1 reachable"]);
  assert.equal(applyChange(updated, { kind: "updated", address: addressOf("t9"), fields: { turn: 1 } }), updated);
  assert.deepEqual(listed(applyChange(updated, everything(terminalAt("t5")))), ["t5 reachable"]);
});

test("an agent is unreachable while its machine isn't connected, also when the machine leaves the list", () => {
  const state = applyMachines(applyChange(nothingKnown, everything(terminalAt("example/t1"), terminalAt("t1"))), machine("connected"), true);
  assert.deepEqual(listed(state), ["example/t1 reachable", "t1 reachable"]);
  [machine("connecting"), machine("needsLogin"), machine("unreachable"), machine("unknown"), []].forEach((links) => {
    const lost = applyMachines(state, links, false);
    assert.deepEqual(listed(lost), ["example/t1 unreachable", "t1 reachable"]);
    assert.equal(agentsIn(lost, agents, () => "serverStarted")[0]?.noMessageBoxBecause, "unreachable");
  });
  assert.equal(applyMachines(state, machine("connected"), false), state);
});

test("an agent of a workspace is reachable before the first reading of the machines", () => {
  assert.deepEqual(listed(applyChange(nothingKnown, everything(terminalAt("example/t1")))), ["example/t1 reachable"]);
});

test("an agent that a snapshot leaves out goes away only if its machine is connected right after", () => {
  const before = applyMachines(applyChange(nothingKnown, everything(terminalAt("example/t1"))), machine("connected"), true);
  const missing = applyChange(before, everything());
  assert.deepEqual(listed(missing), ["example/t1 unreachable"]);
  assert.deepEqual(listed(applyMachines(missing, machine("connected"), true)), []);
  assert.deepEqual(listed(applyMachines(missing, machine("connected"), false)), ["example/t1 unreachable"]);
  const kept = applyMachines(missing, [], true);
  assert.deepEqual(listed(kept), ["example/t1 unreachable"]);
  assert.deepEqual(listed(applyMachines(kept, machine("connected"), true)), ["example/t1 unreachable"]);
  assert.deepEqual(listed(applyChange(kept, everything(terminalAt("example/t1", { isLive: false })))), []);
});

function liveAgents() {
  const timers: { readonly delay: number; readonly run: () => void }[] = [];
  const streams: { readonly send: (change: TerminalChange) => void; readonly end: () => void }[] = [];
  const readings: { readonly resolve: (links: readonly MachineLink[]) => void; readonly reject: () => void }[] = [];
  const counts = { changes: 0, stops: 0 };
  const live = followAgents({
    heldBecause: () => null,
    onCreated: () => undefined,
    agents,
    onChange: () => void (counts.changes += 1),
    after: (delay, run) => {
      const timer = { delay, run };
      timers.push(timer);
      return () => void (timers.includes(timer) && timers.splice(timers.indexOf(timer), 1));
    },
    terminals: {
      machines: () => new Promise((resolve, reject) => void readings.push({ resolve, reject: () => reject(new Error("example")) })),
      follow: (send) => {
        const { promise, resolve } = Promise.withResolvers<void>();
        streams.push({ send, end: resolve });
        return { ended: promise, stop: () => void (counts.stops += 1) };
      },
    },
  });
  const fire = async (delay: number) => {
    const index = timers.findIndex((timer) => timer.delay === delay);
    assert.notEqual(index, -1, `a timer of ${delay}`);
    timers.splice(index, 1)[0]?.run();
    await settle();
  };
  const addresses = () => live.agents().map(({ address, isReachable }) => `${address} ${isReachable}`);
  return { live, timers, streams, readings, counts, fire, addresses };
}

test("when the events end, the last list stays and they start again after 1, 2, 5 and then 10 s", async () => {
  const { live, streams, fire, addresses } = liveAgents();
  assert.equal(live.connection(), "reconnecting");
  streams[0]?.send(everything(terminalAt("t1")));
  assert.equal(live.connection(), "connected");
  for (const delay of [1000, 2000, 5000, 10_000, 10_000]) {
    streams.at(-1)?.end();
    await settle();
    assert.deepEqual([live.connection(), addresses()], ["reconnecting", ["t1 true"]]);
    await fire(delay);
  }
  streams.at(-1)?.send(everything());
  assert.deepEqual([live.connection(), addresses()], ["connected", []]);
  streams.at(-1)?.end();
  await settle();
  await fire(1000);
  assert.equal(streams.length, 7);
});

test("the machines are read one at a time, every 5 s, and again after a snapshot", async () => {
  const { streams, readings, fire, addresses, counts } = liveAgents();
  streams[0]?.send(everything(terminalAt("example/t1")));
  assert.equal(readings.length, 1);
  readings[0]?.resolve(machine("connected"));
  await settle();
  assert.equal(readings.length, 2);
  readings[1]?.resolve(machine("connected"));
  await settle();
  const { changes } = counts;
  await fire(5000);
  readings[2]?.reject();
  await settle();
  assert.deepEqual([addresses(), counts.changes], [["example/t1 true"], changes]);
  await fire(5000);
  readings[3]?.resolve(machine("unreachable"));
  await settle();
  assert.deepEqual([addresses(), counts.changes], [["example/t1 false"], changes + 1]);
});

test("a reading that began before the snapshot doesn't take an agent away", async () => {
  const { streams, readings, addresses } = liveAgents();
  streams[0]?.send(everything(terminalAt("example/t1")));
  streams[0]?.send(everything());
  readings[0]?.resolve(machine("connected"));
  await settle();
  assert.deepEqual(addresses(), ["example/t1 false"]);
  readings[1]?.resolve(machine("connected"));
  await settle();
  assert.deepEqual(addresses(), []);
});

test("a snapshot between two readings leaves only one timer", async () => {
  const { streams, readings, timers } = liveAgents();
  readings[0]?.resolve([]);
  await settle();
  streams[0]?.send(everything());
  readings[1]?.resolve([]);
  await settle();
  assert.deepEqual(timers.map(({ delay }) => delay), [5000]);
});

test("a stop while the events are down doesn't start them again", async () => {
  const { live, streams, timers } = liveAgents();
  streams[0]?.end();
  await settle();
  assert.equal(timers.length, 1);
  live.stop();
  assert.equal(timers.length, 0);
});

test("a stop ends the events and leaves no timer", async () => {
  const { live, streams, readings, timers, counts } = liveAgents();
  readings[0]?.resolve([]);
  await settle();
  const { changes } = counts;
  live.stop();
  streams[0]?.send(everything(terminalAt("t1")));
  streams[0]?.end();
  await settle();
  assert.deepEqual([timers.length, counts.stops, counts.changes, live.agents().length, streams.length], [0, 1, changes, 0, 1]);
});
