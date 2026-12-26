import assert from "node:assert/strict";
import test from "node:test";
import { createDevin } from "../server/adapters/harnesses/devin/agent.ts";
import { createDroid } from "../server/adapters/harnesses/droid/agent.ts";
import { TerminalsError, type NewTerminal } from "../server/core/ports/terminals.ts";
import type { Creation, Worktrees } from "../server/core/ports/worktrees.ts";
import { createTasks, type TaskRequest, type TaskResult } from "../server/core/tasks/tasks.ts";
import type { KnownWorkspaces } from "../server/core/workspaces/live.ts";
import { acceptsTasksAt } from "../server/core/workspaces/live.ts";

const repository = { name: "example", path: "/example", worktreeRoot: "/trees", defaultBase: "origin/main" };
const request: TaskRequest = { machine: "coder.example", repository: "example", baseReference: "origin/main", branch: "fix/a", agent: "devin", prompt: "it's \"quoted\"; $(id)\nline é ⛬" };
const settle = () => new Promise((resolve) => setImmediate(resolve));

function fixture(changes: Partial<Worktrees> = {}, open: () => Promise<{ machine: string; terminal: string }> = async () => ({ machine: "coder.example", terminal: "t3" })) {
  const calls: string[] = [];
  const opened: NewTerminal[] = [];
  const clock = { milliseconds: 0 };
  const listed: string[] = [];
  let accepts = true;
  const worktrees: Worktrees = {
    findBase: async () => (calls.push("base"), { commit: "abc", committedAtMilliseconds: 1 }),
    checkBranch: async () => (calls.push("branch"), { kind: "free" }),
    findFolder: async (_repository, root, name) => (calls.push("folder"), { path: `/real${root}/${name}`, use: "free" }),
    create: async ({ branch, baseCommit, path }) => (calls.push(`create ${branch} ${baseCommit} ${path}`), { kind: "created" }),
    changesSince: async () => assert.fail("a task reads no changes"),
    ...changes,
  };
  const tasks = createTasks({
    repositories: [repository],
    agents: [createDroid(["droid"]), createDevin(["devin", "--"])],
    worktrees,
    terminals: { open: (terminal) => (calls.push("open"), opened.push(terminal), open()) },
    acceptsTasks: () => accepts,
    isListed: (address) => listed.includes(address),
    now: () => clock.milliseconds,
    newName: () => "task-1a2b3c4d",
  });
  return { tasks, calls, opened, clock, listed, refuse: () => void (accepts = false) };
}

const failed = (leftBranch: boolean, leftFolder: boolean): Creation => ({ kind: "failed", explanation: "fatal: example", leftBranch, leftFolder });
const messageOf = (result: TaskResult) => (result.kind === "started" ? assert.fail("started") : result.message);

test("a task checks the base, the branch and the folder, and opens the agent in the new worktree", async () => {
  const { tasks, calls, opened } = fixture();
  assert.deepEqual(await tasks.start("1", request), { kind: "started", address: "coder.example/t3", worktreePath: "/real/trees/fix-a" });
  assert.deepEqual(calls, ["base", "branch", "folder", "create fix/a abc /real/trees/fix-a", "open"]);
  assert.deepEqual(opened, [{ machine: "coder.example", name: "task-1a2b3c4d", directory: "/real/trees/fix-a", labels: { "guild.repository": "example", "guild.branch": "fix/a", "guild.base": "abc" }, command: ["devin", "--", request.prompt] }]);
});

test("a wrong field is refused before anything runs", async () => {
  const { tasks, calls, refuse } = fixture();
  const wrong: readonly Partial<TaskRequest>[] = [
    { repository: "other" }, { agent: "other" }, { prompt: " \n" }, { prompt: "-rf" }, { prompt: "a\0b" }, { prompt: "a".repeat(20_001) },
    ...["", "-b", "/a", "a b", "a;id", "$(id)", "a\nb", "a'b", "é", "a".repeat(201)].flatMap((name) => [{ branch: name }, { baseReference: name }]),
  ];
  for (const [index, change] of wrong.entries()) assert.equal((await tasks.start(`${index}`, { ...request, ...change })).kind, "failed", JSON.stringify(change));
  refuse();
  assert.match(messageOf(await tasks.start("place", request)), /doesn't accept tasks/);
  assert.deepEqual(calls, []);
});

test("the same request twice makes one task, also while the first one runs", async () => {
  const { tasks, calls } = fixture();
  const results = await Promise.all([tasks.start("1", request), tasks.start("1", { ...request })]);
  results.push(await tasks.start("1", request));
  assert.deepEqual(results.map((result) => result === results[0]), [true, true, true]);
  assert.equal(calls.filter((call) => call === "open").length, 1);
});

test("the same id with any other content is refused, and doesn't get the earlier answer", async () => {
  const { tasks, calls } = fixture();
  await tasks.start("1", request);
  for (const change of [{ machine: null }, { repository: "b" }, { baseReference: "b" }, { branch: "b" }, { agent: "droid" }, { prompt: "b" }]) {
    assert.match(messageOf(await tasks.start("1", { ...request, ...change })), /already used for another task/);
  }
  assert.equal(calls.filter((call) => call === "open").length, 1);
});

test("nothing is created when the base is missing, or when the branch or the folder is taken", async () => {
  const cases: readonly (readonly [Partial<Worktrees>, RegExp, string | null])[] = [
    [{ findBase: async () => null }, /origin\/main isn't in the repository/, null],
    [{ findBase: () => Promise.reject(new Error("example")) }, /couldn't be checked\. Nothing was created/, null],
    [{ checkBranch: async () => ({ kind: "invalid" }) }, /doesn't accept this name/, null],
    [{ checkBranch: async () => ({ kind: "taken", branch: "fix/a", worktreePath: "/trees/old", isMissing: false }) }, /already exists, in the worktree below\. Use another name\.$/, "/trees/old"],
    [{ checkBranch: async () => ({ kind: "taken", branch: "Fix/a", worktreePath: "/trees/old", isMissing: false }) }, /^The branch Fix\/a already exists, in the worktree below\. In this repository, fix\/a is the same name, because upper and lower case don't count\. Use another name\.$/, "/trees/old"],
    [{ checkBranch: async () => ({ kind: "taken", branch: "Fix/a", worktreePath: null, isMissing: false }) }, /^The branch Fix\/a already exists, without a worktree\. In this repository, fix\/a is the same name, because upper and lower case don't count\. Use another name\.$/, null],
    [{ checkBranch: async () => ({ kind: "taken", branch: "fix/a", worktreePath: null, isMissing: false }) }, /without a worktree\. A creation that failed can leave it/, null],
    [{ checkBranch: async () => ({ kind: "taken", branch: "fix/a", worktreePath: "/trees/old", isMissing: true }) }, /^The branch fix\/a already exists\. The folder \/trees\/old is missing, .*Its disk may not be connected\..* Use another name\.$/, null],
    [{ findFolder: async () => ({ path: "/trees/fix-a", use: "missing" }) }, /^The folder \/trees\/fix-a is missing, but Git still has it as a worktree\..* Nothing was created\./, null],
    [{ findFolder: async () => ({ path: "/trees/fix-a", use: "taken" }) }, /already exists: \/trees\/fix-a\. Names that differ only in \/ and -/, null],
  ];
  for (const [changes, message, path] of cases) {
    const { tasks, calls } = fixture(changes);
    const result = await tasks.start("1", request);
    assert.match(messageOf(result), message);
    assert.deepEqual([result.kind, result.worktreePath], ["failed", path]);
    assert.ok(!calls.some((call) => call.startsWith("create") || call === "open"));
  }
});

test("a creation that failed says what was left, and the agent isn't started", async () => {
  const cases: readonly (readonly [Creation, string, RegExp, string | null])[] = [
    [failed(false, false), "failed", /Nothing was left\. Git said: fatal: example$/, null],
    [failed(true, false), "failed", /after it created the branch fix\/a, which was left without a folder.*fatal: example$/, null],
    [failed(true, true), "failed", /folder of the worktree was left/, "/real/trees/fix-a"],
    [{ kind: "unconfirmed" }, "unconfirmed", /may exist/, "/real/trees/fix-a"],
  ];
  for (const [creation, kind, message, path] of cases) {
    const { tasks, calls } = fixture({ create: async () => creation });
    const result = await tasks.start("1", request);
    assert.match(messageOf(result), message);
    assert.deepEqual([result.kind, result.worktreePath, calls.includes("open")], [kind, path, false]);
  }
});

test("an agent that didn't start keeps the worktree, and one in doubt is never started again", async () => {
  const refused = fixture({}, () => Promise.reject(new TerminalsError("example", true)));
  const certain = await refused.tasks.start("1", request);
  assert.deepEqual([certain.kind, certain.worktreePath], ["failed", "/real/trees/fix-a"]);
  assert.match(messageOf(certain), /agent didn't start\. The worktree was kept/);
  for (const error of [new TerminalsError("example", false), new Error("example")]) {
    const { tasks, calls } = fixture({}, () => Promise.reject(error));
    const doubt = await tasks.start("1", request);
    await tasks.start("1", request);
    assert.deepEqual([doubt.kind, doubt.worktreePath], ["unconfirmed", "/real/trees/fix-a"]);
    assert.match(messageOf(doubt), /an agent with the branch fix\/a/);
    assert.equal(calls.filter((call) => call === "open").length, 1);
  }
});

test("two worktrees of one machine are checked and created one after the other", async () => {
  const waiting: (() => void)[] = [];
  const { tasks, calls } = fixture({ create: ({ branch }) => (calls.push(`create ${branch}`), new Promise((resolve) => void waiting.push(() => resolve({ kind: "created" })))) });
  const first = tasks.start("1", { ...request, branch: "a/b" });
  const second = tasks.start("2", { ...request, branch: "a-b" });
  await settle();
  assert.deepEqual(calls, ["base", "branch", "folder", "create a/b"]);
  waiting[0]?.();
  await first;
  await settle();
  assert.equal(calls.filter((call) => call === "folder").length, 2);
  waiting[1]?.();
  assert.equal((await second).kind, "started");
});

test("a machine is creating a task from the request until its agent is on the list, or for 10 s more", async () => {
  const waiting: ((address: { machine: string; terminal: string }) => void)[] = [];
  const { tasks, listed, clock } = fixture({}, () => new Promise((resolve) => void waiting.push(resolve)));
  const creating = () => ["coder.example", "coder.other", null].map(tasks.isCreatingTask);
  assert.deepEqual(creating(), [false, false, false]);
  const result = tasks.start("1", request);
  assert.deepEqual(creating(), [true, false, false]);
  await settle();
  clock.milliseconds = 60_000;
  assert.deepEqual([waiting.length, creating()], [1, [true, false, false]]);
  waiting[0]?.({ machine: "coder.example", terminal: "t3" });
  await result;
  assert.deepEqual(creating(), [true, false, false]);
  clock.milliseconds = 69_999;
  assert.deepEqual(creating(), [true, false, false]);
  listed.push("coder.example/t3");
  assert.deepEqual(creating(), [false, false, false]);
  listed.length = 0;
  clock.milliseconds = 70_000;
  assert.deepEqual(creating(), [false, false, false]);
});

test("a task in doubt counts as being created for 10 s, and one that failed doesn't", async () => {
  const doubt = fixture({}, () => Promise.reject(new Error("example")));
  await doubt.tasks.start("1", request);
  assert.equal(doubt.tasks.isCreatingTask("coder.example"), true);
  doubt.clock.milliseconds = 10_000;
  assert.equal(doubt.tasks.isCreatingTask("coder.example"), false);
  const { tasks, refuse } = fixture();
  refuse();
  await tasks.start("1", request);
  assert.equal(tasks.isCreatingTask("coder.example"), false);
});

test("the base is found only for a known repository, a valid name and a place that accepts tasks", async () => {
  const { tasks, calls, refuse } = fixture();
  assert.deepEqual(await tasks.findBase(null, "example", "main"), { commit: "abc", committedAtMilliseconds: 1 });
  const refused = [await tasks.findBase(null, "other", "main"), await tasks.findBase(null, "example", "--all")];
  refuse();
  refused.push(await tasks.findBase(null, "example", "main"));
  assert.deepEqual([refused.map((answer) => "kind" in answer && answer.reason), calls], [["notFound", "invalid", "conflict"], ["base"]]);
});

test("a task runs in a workspace that accepts it, or on this computer when Coder isn't used", () => {
  const known: KnownWorkspaces = { kind: "listed", workspaces: [{ name: "example", machine: "coder.example", template: "", state: "running", deletionAtMilliseconds: null, problem: null }] };
  assert.equal(acceptsTasksAt("coder.example", known, () => "connected"), true);
  assert.equal(acceptsTasksAt("coder.example", known, () => "unreachable"), false);
  assert.equal(acceptsTasksAt("coder.other", known, () => "connected"), false);
  assert.equal(acceptsTasksAt(null, known, () => "connected"), false);
  assert.equal(acceptsTasksAt("coder.example", { kind: "unavailable", instruction: "" }, () => "connected"), false);
  assert.equal(acceptsTasksAt(null, null, () => null), true);
  assert.equal(acceptsTasksAt("coder.example", null, () => "connected"), false);
});
