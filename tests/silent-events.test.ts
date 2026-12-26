import assert from "node:assert/strict";
import { chmodSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createTerminals } from "../server/adapters/hc/terminals.ts";
import { followAgents } from "../server/core/agents/live.ts";
import { until } from "./sessions.ts";
import { temporaryFolder } from "./team-folders.ts";

const look = 15_000;
const list = `echo '{"seq":1,"terminals":[]}'`;
// It doesn't obey SIGTERM.
const silence = "trap '' TERM\nexec sleep 20";
const heartbeat = `echo '{"method":"heartbeat"}'`;

// The time of the looks is false, and the process is a real one.
function world(context: TestContext, script: string) {
  const command = join(temporaryFolder(context), "hc");
  writeFileSync(command, `#!/bin/sh\n${script}\n`);
  chmodSync(command, 0o700);
  context.mock.timers.enable({ apis: ["setInterval"] });
  const { mock } = context.mock.method(JSON, "parse");
  const counts = { changes: 0, ends: 0 };
  const terminals = createTerminals({ command, environment: process.env });
  const follow = () => {
    const following = terminals.follow(() => void (counts.changes += 1));
    void following.ended.then(() => void (counts.ends += 1));
    context.after(() => following.stop());
    return following;
  };
  return { terminals, follow, counts, lines: () => mock.callCount(), pass: () => context.mock.timers.tick(look) };
}

for (const [name, script, changes] of [["nothing", silence, 0], ["only the first list", `${list}\n${silence}`, 1]] as const) {
  test(`hc events that says ${name} is ended at the third look, also when it doesn't obey`, { timeout: 15_000 }, async (context) => {
    const { follow, counts, pass } = world(context, script);
    const { ended } = follow();
    await until(() => counts.changes === changes);
    [1, 2].forEach(pass);
    await new Promise((resolve) => setTimeout(resolve, 200));
    assert.equal(counts.ends, 0);
    pass();
    await ended;
    assert.equal(counts.changes, changes);
  });
}

test("hc events with only heartbeats is never ended", { timeout: 15_000 }, async (context) => {
  const { follow, counts, lines, pass } = world(context, `${list}\nwhile sleep 0.05; do ${heartbeat}; done`);
  follow();
  for (let looks = 0; looks < 6; looks += 1) {
    const before = lines();
    await until(() => lines() > before + 1);
    pass();
  }
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.deepEqual(counts, { changes: 1, ends: 0 });
});

test("after a silence the list is reconnecting, and hc events starts again", { timeout: 15_000 }, async (context) => {
  const { terminals, pass } = world(context, `${list}\n${silence}`);
  const starts: (() => void)[] = [];
  const live = followAgents({
    terminals: { follow: terminals.follow, machines: () => new Promise(() => undefined) },
    agents: [], heldBecause: () => null, onCreated: () => undefined, onChange: () => undefined,
    after: (_milliseconds, run) => (starts.push(run), () => undefined),
  });
  context.after(live.stop);
  await until(() => live.connection() === "connected");
  [1, 2, 3].forEach(pass);
  await until(() => live.connection() === "reconnecting");
  assert.equal(starts.length, 1);
  starts[0]?.();
  await until(() => live.connection() === "connected");
});
