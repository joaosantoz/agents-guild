import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { createMachines, type CoderOptions } from "../server/adapters/workspaces/machines.ts";
import { until } from "./sessions.ts";
import type { WorkspaceList } from "../server/core/ports/machines.ts";

const url = "https://coder.example.com";
const login = { output: JSON.stringify([{ url: `${url}/`, username: "example" }]) };
const listOf = (...builds: readonly object[]) => ({ output: JSON.stringify(builds.map((build, index) => ({ name: `example-${index}`, template_name: "base", latest_build: build }))) });
const instructionOf = (list: WorkspaceList) => (list.kind === "unavailable" ? list.instruction : assert.fail("the list is available"));

function fakeCoder(context: TestContext, changes: Partial<CoderOptions> = {}) {
  const folder = mkdtempSync("/tmp/agents-guild-");
  context.after(() => rmSync(folder, { recursive: true, force: true }));
  const answers = (command: "whoami" | "list" | "start" | "stop", answer: object) => writeFileSync(`${folder}/coder-${command}`, JSON.stringify(answer));
  const calls = () => readFileSync(`${folder}/coder-arguments`, "utf8").trim().split("\n").map((line) => JSON.parse(line)[0]);
  const machines = createMachines({ url, command: fileURLToPath(new URL("fakes/coder.ts", import.meta.url)), environment: { PATH: process.env.PATH, FAKE_CODER_FOLDER: folder }, timeoutMilliseconds: 10_000, turnTimeoutMilliseconds: 10_000, ...changes });
  answers("whoami", login);
  answers("list", listOf({ status: "running" }));
  return { folder, answers, calls, machines };
}

test("the workspaces are listed with their machine in hc, only by commands that read", async (context) => {
  const { folder, machines } = fakeCoder(context);
  assert.deepEqual(await machines.list(), { kind: "listed", workspaces: [{ name: "example-0", machine: "coder.example-0", template: "base", state: "running", deletionAtMilliseconds: null }] });
  assert.equal(readFileSync(`${folder}/coder-arguments`, "utf8"), `["whoami","--output","json"]\n["list","--output","json"]\n`);
});

test("each state of a build has its state here, and any other is unknown", async (context) => {
  const { answers, machines } = fakeCoder(context);
  const states = { starting: "starting", running: "running", stopping: "stopping", stopped: "stopped", failed: "failed", deleting: "deleting", deleted: "deleting", canceling: "unknown", canceled: "unknown", new_state: "unknown" };
  const transitions = { start: "starting", stop: "stopping", delete: "deleting", other: "unknown" };
  answers("list", listOf(...Object.keys(states).map((status) => ({ status })), ...Object.keys(transitions).map((transition) => ({ status: "pending", transition }))));
  const list = await machines.list();
  assert.deepEqual(list.kind === "listed" && list.workspaces.map(({ state }) => state), [...Object.values(states), ...Object.values(transitions)]);
});

test("the login is checked at the start and after a failure, and not in between", async (context) => {
  const { answers, calls, machines } = fakeCoder(context);
  await machines.list();
  await machines.list();
  assert.deepEqual(calls(), ["whoami", "list", "list"]);
  answers("list", { code: 1 });
  assert.match(instructionOf(await machines.list()), /coder login https:\/\/coder\.example\.com$/);
  answers("list", listOf());
  assert.deepEqual(await machines.list(), { kind: "listed", workspaces: [] });
  assert.deepEqual(calls(), ["whoami", "list", "list", "list", "whoami", "list"]);
});

test("before turning, the address is checked again, and another Coder isn't asked for its workspaces", async (context) => {
  const { answers, calls, machines } = fakeCoder(context);
  await machines.list();
  assert.equal((await machines.listBeforeTurning()).kind, "listed");
  answers("whoami", { output: JSON.stringify([{ url: "https://other.example.com" }]) });
  assert.match(instructionOf(await machines.listBeforeTurning()), /another address\. Run: coder login https:\/\/coder\.example\.com$/);
  assert.match(instructionOf(await machines.list()), /another address/);
  assert.deepEqual(calls(), ["whoami", "list", "whoami", "list", "whoami", "whoami"]);
});

test("without a login, or with another address, the workspaces aren't asked", async (context) => {
  const { answers, calls, machines } = fakeCoder(context);
  answers("whoami", { code: 1 });
  assert.match(instructionOf(await machines.list()), /confirm the login\. Run: coder login https:\/\/coder\.example\.com$/);
  answers("whoami", { output: JSON.stringify([{ url: "http://127.0.0.1:3000" }]) });
  assert.match(instructionOf(await machines.list()), /another address\. Run: coder login https:\/\/coder\.example\.com$/);
  assert.deepEqual(calls(), ["whoami", "whoami"]);
});

test("an answer that can't be understood is a failure, never an empty list", async (context) => {
  const { answers, machines } = fakeCoder(context);
  for (const output of ["", "not JSON", "null", "{}", `[{"latest_build":{"status":"running"}}]`]) {
    answers("list", { output });
    assert.match(instructionOf(await machines.list()), /didn't list/);
  }
});

test("a command that hangs is ended, and one that doesn't exist says where to look", async (context) => {
  const slow = fakeCoder(context, { timeoutMilliseconds: 500 });
  slow.answers("whoami", { waits: true });
  assert.match(instructionOf(await slow.machines.list()), /confirm the login/);
  const missing = fakeCoder(context, { command: "/nowhere/coder" });
  assert.match(instructionOf(await missing.machines.list()), /coder\.command/);
});

test("the date of deletion comes from Coder, and a missing or strange one is no date", async (context) => {
  const { answers, machines } = fakeCoder(context);
  const dates = ["2030-01-02T03:04:05Z", null, "soon", undefined];
  answers("list", { output: JSON.stringify(dates.map((deleting_at, index) => ({ name: `example-${index}`, latest_build: {}, deleting_at }))) });
  const list = await machines.list();
  assert.deepEqual(list.kind === "listed" && list.workspaces.map(({ deletionAtMilliseconds }) => deletionAtMilliseconds), [Date.UTC(2030, 0, 2, 3, 4, 5), null, null, null]);
});

test("turning on and off run one command each, and say how it ended", async (context) => {
  const { folder, answers, machines } = fakeCoder(context, { turnTimeoutMilliseconds: 1500 });
  answers("start", {});
  answers("stop", {});
  assert.deepEqual([await machines.turnOn("example"), await machines.turnOff("example")], ["accepted", "accepted"]);
  assert.equal(readFileSync(`${folder}/coder-arguments`, "utf8"), `["start","example","--yes","--no-wait"]\n["stop","example","--yes"]\n`);
  answers("stop", { code: 1 });
  assert.equal(await machines.turnOff("example"), "failed");
  answers("stop", { waits: true });
  assert.equal(await machines.turnOff("example"), "unconfirmed");
  assert.equal(await fakeCoder(context, { command: "/nowhere/coder" }).machines.turnOn("example"), "notStarted");
});

test("a question of the command gets no answer, and doesn't wait", async (context) => {
  const { answers, machines } = fakeCoder(context);
  answers("stop", { asks: true, code: 1 });
  assert.equal(await machines.turnOff("example"), "failed");
});

test("a name that could be an option or another command never runs", async (context) => {
  const { folder, machines } = fakeCoder(context);
  for (const name of ["", "--all", "-y", "other/example", "example one", "example\n"]) {
    assert.deepEqual([await machines.turnOn(name), await machines.turnOff(name)], ["failed", "failed"]);
  }
  assert.equal(existsSync(`${folder}/coder-arguments`), false);
});

test("the end stops the commands that run, and no other starts", async (context) => {
  const { folder, answers, machines } = fakeCoder(context);
  answers("stop", { waits: true });
  const turning = machines.turnOff("example");
  await until(() => existsSync(`${folder}/coder-arguments`));
  machines.stop();
  assert.equal(await turning, "unconfirmed");
  assert.equal(await machines.turnOn("example"), "notStarted");
});
