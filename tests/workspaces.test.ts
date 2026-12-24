import assert from "node:assert/strict";
import test from "node:test";
import type { Workspace, WorkspaceList } from "../server/core/ports/machines.ts";
import { acceptsTasks, followWorkspaces } from "../server/core/workspaces/live.ts";

const workspace: Workspace = { name: "example", machine: "coder.example", template: "base", state: "running", deletionAtMilliseconds: null };
const listed: WorkspaceList = { kind: "listed", workspaces: [workspace] };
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
  const live = followWorkspaces({
    machines: { list: () => (readings.push(Promise.withResolvers()), readings.at(-1)?.promise ?? assert.fail()) },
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
  assert.deepEqual([live.known(), changes, timers.map(({ delay }) => delay)], [listed, 1, [10_000]]);
  timers[0]?.run();
  await answer({ ...listed });
  timers[1]?.run();
  await answer(null);
  assert.deepEqual([live.known(), changes, readings.length, timers.length], [listed, 1, 3, 3]);
  timers[2]?.run();
  live.stop();
  await answer({ kind: "unavailable", instruction: "example" });
  assert.deepEqual([live.known(), changes, timers.length, cancelled], [listed, 1, 3, 1]);
});
