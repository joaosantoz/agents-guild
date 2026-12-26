import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import type { WebSocket } from "ws";
import type { ApplicationState } from "../contract/state.ts";
import { followAgents } from "../server/core/agents/live.ts";
import type { Agent } from "../server/core/ports/agent.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import type { KnownWorkspaces } from "../server/core/workspaces/live.ts";
import { applicationStateOf, createStateSource } from "../server/http/state.ts";
import { rowsOf } from "../web/agents/rows.ts";

const thirdAgent: Agent = {
  name: "third",
  returnsMessageAfterStop: "no",
  startCommand: (prompt) => ["third", prompt],
  isProgramOf: ({ command }) => command[0] === "third",
  recognizes: ({ command }) => command[0] === "third",
  titleOf: ({ title }) => title,
};
const terminal: Terminal = {
  session: { address: { machine: "coder.example", terminal: "t1" }, createdAtMilliseconds: 1000 }, isLive: true, end: null, endsWithProgram: true, isProgramRunning: true, processId: 100, name: null, title: "Example", directory: "/", command: ["third", "Example"],
  foregroundProgram: "third", foregroundDirectory: "/", labels: {}, hasReportedStatus: true, status: { state: "working", program: "third", blockedKind: null, message: null }, statusChangedAtMilliseconds: 2000, turn: 0,
};
const known = (value: KnownWorkspaces) => ({ known: () => value });
const running = known({ kind: "listed", workspaces: [{ name: "example", machine: "coder.example", template: "base", state: "running", deletionAtMilliseconds: null, problem: null }] });

async function thirdAgentLive() {
  const live = followAgents({
    heldBecause: () => null,
    onCreated: () => undefined,
    agents: [thirdAgent],
    terminals: {
      machines: async () => [{ name: "coder.example", state: "connected" }],
      follow: (send) => (send({ kind: "everything", terminals: [terminal] }), { ended: new Promise(() => undefined), stop: () => undefined }),
    },
    after: () => () => undefined,
    onChange: () => undefined,
  });
  await new Promise((resolve) => setImmediate(resolve));
  return live;
}

test("a third agent reaches the page without a change in the core", async () => {
  const [row] = rowsOf(applicationStateOf(await thirdAgentLive(), running).agents, new Map(), 10_000);
  assert.deepEqual([row?.title, row?.text, row?.details], ["Example", "Working", ["third", "coder.example"]]);
});

test("a workspace names the agents that may be working in it", async () => {
  const [workspace] = applicationStateOf(await thirdAgentLive(), running).workspaces;
  assert.deepEqual(workspace?.mayBeWorking, [{ address: "coder.example/t1", createdAtMilliseconds: 1000 }]);
});

test("the agents don't depend on Coder: failing, missing or without their workspace", async () => {
  const live = await thirdAgentLive();
  const cases = [
    { workspaces: running, coder: "ready", accepts: [true] },
    { workspaces: known({ kind: "listed", workspaces: [] }), coder: "ready", accepts: [] },
    { workspaces: known({ kind: "unavailable", instruction: "Example" }), coder: "unavailable", accepts: [] },
    { workspaces: known({ kind: "checking" }), coder: "checking", accepts: [] },
    { workspaces: null, coder: "off", accepts: [] },
  ];
  cases.forEach(({ workspaces, coder, accepts }) => {
    const state = applicationStateOf(live, workspaces);
    assert.deepEqual([state.coder.kind, state.agents.map(({ address }) => address), state.workspaces.map(({ acceptsTasks }) => acceptsTasks)], [coder, ["coder.example/t1"], accepts]);
  });
});

function stateSource() {
  let version = 0;
  let reads = 0;
  const timers: (() => void)[] = [];
  const delays = new Set<number>();
  const source = createStateSource({
    read: () => ((reads += 1), { terminals: "connected", coder: { kind: "unavailable", instruction: `${version}` }, agents: [], workspaces: [], team: null, board: null, rooms: null, notes: null, usage: null, inbox: null, awake: null, browsers: null }),
    after: (delay, run) => (delays.add(delay), timers.push(run), () => undefined),
  });
  const connect = () => {
    const received: string[] = [];
    const flushes: (() => void)[] = [];
    const socket = Object.assign(new EventEmitter(), {
      send: (text: string, sent: () => void) => {
        const { coder }: ApplicationState = JSON.parse(text);
        received.push(coder.kind === "unavailable" ? coder.instruction : "");
        flushes.push(sent);
      },
    });
    void source.route.accept(socket as unknown as WebSocket, {});
    return { received, flush: () => flushes.shift()?.(), close: () => socket.emit("close") };
  };
  const change = () => {
    version += 1;
    source.changed();
  };
  return { connect, change, repeat: source.changed, reads: () => reads, delays, pass: () => timers.shift()?.(), timers };
}

test("without a browser, a change builds nothing and starts no timer", () => {
  const { connect, change, reads, timers } = stateSource();
  change();
  assert.deepEqual([reads(), timers.length], [0, 0]);
  const browser = connect();
  assert.deepEqual(browser.received, ["1"]);
  browser.close();
  change();
  assert.deepEqual([reads(), timers.length], [1, 0]);
});

test("many changes become one state each 100 ms, and the last one always arrives", () => {
  const { connect, change, delays, pass, timers } = stateSource();
  const browser = connect();
  browser.flush();
  change();
  browser.flush();
  change();
  change();
  assert.deepEqual(browser.received, ["0", "1"]);
  pass();
  browser.flush();
  assert.deepEqual([browser.received, [...delays]], [["0", "1", "3"], [100]]);
  pass();
  assert.deepEqual([browser.received.length, timers.length], [3, 0]);
});

test("a slow browser skips to the newest state, and doesn't hold the others", () => {
  const { connect, change, pass } = stateSource();
  const [slow, fast] = [connect(), connect()];
  fast.flush();
  [1, 2, 3].forEach(() => {
    change();
    fast.flush();
    pass();
  });
  assert.deepEqual([slow.received, fast.received], [["0"], ["0", "1", "2", "3"]]);
  slow.flush();
  assert.deepEqual([slow.received, fast.received], [["0", "3"], ["0", "1", "2", "3"]]);
});

test("a change that the page wouldn't see isn't sent", () => {
  const { connect, repeat } = stateSource();
  const browser = connect();
  browser.flush();
  repeat();
  assert.deepEqual(browser.received, ["0"]);
});
