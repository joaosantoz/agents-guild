import assert from "node:assert/strict";
import test from "node:test";
import type { LiveAgent } from "../server/core/agents/view.ts";
import type { TurnReport, Workspace, WorkspaceList } from "../server/core/ports/machines.ts";
import { mayBeWorkingIn } from "../server/core/workspaces/agents.ts";
import { acceptsTasks, followWorkspaces } from "../server/core/workspaces/live.ts";

const workspace: Workspace = { name: "example", machine: "coder.example", template: "base", state: "running", deletionAtMilliseconds: null };
const listed: WorkspaceList = { kind: "listed", workspaces: [workspace] };
const shown = { kind: "listed", workspaces: [{ ...workspace, problem: null }] };
const settle = () => new Promise((resolve) => setImmediate(resolve));

test("a workspace accepts tasks only while it runs and its machine is connected", () => {
  assert.equal(acceptsTasks(workspace, "connected"), true);
  (["connecting", "needsLogin", "unreachable", "unknown", null] as const).forEach((link) => assert.equal(acceptsTasks(workspace, link), false));
  (["starting", "stopping", "stopped", "failed", "deleting", "unknown"] as const).forEach((state) => assert.equal(acceptsTasks({ ...workspace, state }, "connected"), false));
});

test("the list is read again 10 s after each answer, and only a different one is a change", async () => {
  const readings: PromiseWithResolvers<WorkspaceList>[] = [];
  const timers: { readonly delay: number; readonly run: () => void }[] = [];
  let changes = 0;
  let cancelled = 0;
  let ends = 0;
  const live = followWorkspaces({
    machines: { list: () => (readings.push(Promise.withResolvers()), readings.at(-1)?.promise ?? assert.fail()), listBeforeTurning: assert.fail, turnOn: assert.fail, turnOff: assert.fail, stop: () => void (ends += 1) },
    agents: () => [],
    isCreatingTask: () => false,
    after: (delay, run) => (timers.push({ delay, run }), () => void (cancelled += 1)),
    onChange: () => void (changes += 1),
  });
  const answer = async (list: WorkspaceList | null) => {
    if (list) readings.at(-1)?.resolve(list);
    if (!list) readings.at(-1)?.reject(new Error("example"));
    await settle();
  };
  assert.deepEqual([live.known(), readings.length, timers.length], [{ kind: "checking" }, 1, 0]);
  await answer(listed);
  assert.deepEqual([live.known(), changes, timers.map(({ delay }) => delay)], [shown, 1, [10_000]]);
  timers[0]?.run();
  await answer({ ...listed });
  timers[1]?.run();
  await answer(null);
  assert.deepEqual([live.known(), changes, readings.length, timers.length], [shown, 1, 3, 3]);
  timers[2]?.run();
  live.stop();
  await answer({ kind: "unavailable", instruction: "example" });
  assert.deepEqual([live.known(), changes, timers.length, cancelled, ends], [shown, 1, 3, 1, 1]);
});

const agent: LiveAgent = {
  address: "coder.example/t1", createdAtMilliseconds: 1000, machine: "coder.example", isReachable: true, agent: "droid", title: "Example", hasReportedStatus: true, status: "working", blockedKind: null, statusMessage: null,
  statusChangedAtMilliseconds: 1000, noMessageBoxBecause: null, heldBecause: "serverStarted", turn: 0, turnSeenInHerdr: 0, location: null, repository: null, branch: null,
};
const reference = { address: agent.address, createdAtMilliseconds: agent.createdAtMilliseconds };

async function turning(initial: Workspace["state"], agents: readonly LiveAgent[] = []) {
  const world: { list: WorkspaceList; fresh?: WorkspaceList; agents: readonly LiveAgent[]; isCreatingTask: boolean } = { list: { kind: "listed", workspaces: [{ ...workspace, state: initial }] }, agents, isCreatingTask: false };
  const commands: string[] = [];
  const reports: PromiseWithResolvers<TurnReport>[] = [];
  const timers: (() => void)[] = [];
  const command = (action: string) => (name: string) => {
    commands.push(`${action} ${name}`);
    reports.push(Promise.withResolvers());
    return reports.at(-1)?.promise ?? assert.fail();
  };
  const live = followWorkspaces({
    machines: { list: async () => world.list, listBeforeTurning: async () => world.fresh ?? world.list, turnOn: command("on"), turnOff: command("off"), stop: () => undefined },
    agents: () => world.agents,
    isCreatingTask: (machine) => machine === "coder.example" && world.isCreatingTask,
    after: (_, run) => (timers.push(run), () => undefined),
    onChange: () => undefined,
  });
  await settle();
  const shownNow = () => {
    const known = live.known();
    const [first] = known.kind === "listed" ? known.workspaces : [];
    return [first?.state, first?.problem?.action, first?.problem?.reason];
  };
  const listAs = (state: Workspace["state"]) => void (world.list = { kind: "listed", workspaces: [{ ...workspace, state }] });
  const poll = async () => {
    timers.shift()?.();
    await settle();
  };
  const report = async (value: TurnReport) => {
    reports.at(-1)?.resolve(value);
    await settle();
  };
  return { live, world, commands, shownNow, listAs, poll, report };
}

test("only an agent of that workspace that stopped or failed surely isn't working", () => {
  const statuses = ["working", "blocked", "unknown", null, "idle", "done", "error"] as const;
  const agents = statuses.map((status, index) => ({ ...agent, status, createdAtMilliseconds: index }));
  const others = [{ ...agent, machine: "coder.other" }, { ...agent, machine: null }];
  assert.deepEqual(mayBeWorkingIn([...agents, ...others], "coder.example").map(({ createdAtMilliseconds }) => createdAtMilliseconds), [0, 1, 2, 3]);
});

test("each state accepts only its own action", async () => {
  const accepted = { stopped: ["on"], failed: ["on", "off"], running: ["off"], starting: [], stopping: [], deleting: [], unknown: [] };
  for (const state of ["stopped", "failed", "running", "starting", "stopping", "deleting", "unknown"] as const) {
    const [on, off] = [await turning(state), await turning(state)];
    const refusals = [await on.live.turnOn("example"), await off.live.turnOff("example", [])];
    assert.deepEqual([...on.commands, ...off.commands], accepted[state].map((action) => `${action} example`), state);
    assert.deepEqual(refusals, ["on", "off"].map((action) => (accepted[state].some((other) => other === action) ? null : "wrongState")), state);
  }
});

test("the state is read again before the command, and nothing runs on an old one", async () => {
  const { live, world, listAs, commands, shownNow } = await turning("running");
  listAs("stopped");
  assert.equal(await live.turnOff("example", []), "wrongState");
  assert.deepEqual(shownNow(), ["stopped", undefined, undefined]);
  world.list = { kind: "unavailable", instruction: "example" };
  assert.equal(await live.turnOn("example"), "listUnavailable");
  listAs("stopped");
  world.fresh = { kind: "unavailable", instruction: "example" };
  assert.equal(await live.turnOn("example"), "listUnavailable");
  world.fresh = { kind: "listed", workspaces: [] };
  assert.equal(await live.turnOn("example"), "notFound");
  assert.equal(await live.turnOn("other"), "notFound");
  assert.deepEqual(commands, []);
});

test("a second click sends nothing, also while the first is only being checked", async () => {
  const { live, commands, report, listAs } = await turning("stopped");
  const first = live.turnOn("example");
  assert.equal(await live.turnOn("example"), "inProgress");
  assert.equal(await first, null);
  assert.equal(await live.turnOn("example"), "inProgress");
  listAs("running");
  await report("accepted");
  assert.equal(await live.turnOff("example", []), null);
  assert.deepEqual(commands, ["on example", "off example"]);
});

test("turning off is refused when an agent that wasn't seen may be working", async () => {
  const { live, world, commands, shownNow } = await turning("running", [agent]);
  assert.equal(await live.turnOff("example", []), "newAgents");
  assert.equal(await live.turnOff("example", [{ ...reference, createdAtMilliseconds: 999 }]), "newAgents");
  assert.deepEqual([commands, shownNow()[0]], [[], "running"]);
  const asked = live.turnOff("example", [reference]);
  world.agents = [agent, { ...agent, address: "coder.example/t2" }];
  assert.equal(await asked, "newAgents");
  world.agents = [agent];
  assert.equal(await live.turnOff("example", [reference]), null);
  assert.deepEqual(commands, ["off example"]);
});

test("turning off is refused while a task is being created there", async () => {
  const { live, world, commands } = await turning("running");
  world.isCreatingTask = true;
  assert.equal(await live.turnOff("example", []), "creatingTask");
  world.isCreatingTask = false;
  assert.equal(await live.turnOff("example", []), null);
  assert.deepEqual(commands, ["off example"]);
});

test("the click shows at once, and holds until Coder's list says the same", async () => {
  const { live, listAs, poll, report, shownNow } = await turning("running");
  const asked = live.turnOff("example", []);
  assert.equal(shownNow()[0], "stopping");
  await asked;
  await poll();
  assert.equal(shownNow()[0], "stopping");
  listAs("stopped");
  await poll();
  assert.equal(shownNow()[0], "stopped");
  await report("accepted");
  assert.deepEqual(shownNow(), ["stopped", undefined, undefined]);
});

test("a command that fails says so until the workspace gets there or someone tries again", async () => {
  const { live, listAs, poll, report, shownNow } = await turning("stopped");
  await live.turnOn("example");
  await report("failed");
  assert.deepEqual(shownNow(), ["stopped", "turnOn", "failed"]);
  await poll();
  assert.deepEqual(shownNow(), ["stopped", "turnOn", "failed"]);
  await live.turnOn("example");
  assert.deepEqual(shownNow(), ["starting", undefined, undefined]);
  await report("unconfirmed");
  assert.deepEqual(shownNow(), ["stopped", "turnOn", "unconfirmed"]);
  listAs("running");
  await poll();
  assert.deepEqual(shownNow(), ["running", undefined, undefined]);
});

test("an answer that arrives after a newer one changes nothing", async () => {
  const readings: PromiseWithResolvers<WorkspaceList>[] = [];
  const list = () => (readings.push(Promise.withResolvers()), readings.at(-1)?.promise ?? assert.fail());
  const live = followWorkspaces({
    machines: { list, listBeforeTurning: list, turnOn: () => new Promise(() => undefined), turnOff: assert.fail, stop: () => undefined },
    agents: () => [],
    isCreatingTask: () => false,
    after: () => () => undefined,
    onChange: () => undefined,
  });
  void live.turnOn("example");
  readings[1]?.resolve({ kind: "listed", workspaces: [{ ...workspace, state: "stopped" }] });
  await settle();
  readings[0]?.resolve({ kind: "listed", workspaces: [] });
  await settle();
  const known = live.known();
  assert.deepEqual(known.kind === "listed" && known.workspaces.map(({ state }) => state), ["starting"]);
});
