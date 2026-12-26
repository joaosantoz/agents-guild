import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { createWorktrees } from "../server/adapters/git/worktrees.ts";
import { createTerminals } from "../server/adapters/hc/terminals.ts";
import { commandsOf, type Session } from "./sessions.ts";

// Temporary: the test that failed by chance, with the folder removed as the end of the test does it.
const make = (): Session => {
  const folder = realpathSync(mkdtempSync("/tmp/agents-guild-late-"));
  symlinkSync(fileURLToPath(new URL("fakes/hc.ts", import.meta.url)), `${folder}/hc`);
  return { folder, options: { command: `${folder}/hc`, environment: { PATH: process.env["PATH"], FAKE_HC_FOLDER: folder } }, servers: [], run: () => "" };
};
const refuse = async (session: Session) => {
  const worktrees = createWorktrees(createTerminals(session.options));
  await assert.rejects(worktrees.checkBranch({ machine: null, path: session.folder }, "main"));
};

test("no command is alive after the refusal", async () => {
  const session = make();
  const terminals = createTerminals(session.options);
  const alive = new Set<string>();
  const left: string[][] = [];
  const worktrees = createWorktrees({
    run: async (request) => {
      const name = request.command.join(" ");
      alive.add(name);
      try {
        return await terminals.run(request);
      } finally {
        alive.delete(name);
      }
    },
  });
  for (let round = 0; round < 10; round += 1) {
    await assert.rejects(worktrees.checkBranch({ machine: null, path: session.folder }, "main"));
    left.push([...alive]);
    await wait(500);
  }
  rmSync(session.folder, { recursive: true, force: true });
  console.log(JSON.stringify(left));
  assert.deepEqual(left.flat(), []);
});

for (const isWaiting of [false, true]) {
  test(`removal after the refusal, ${isWaiting ? "after its commands end" : "at once"}`, async () => {
    const codes: unknown[] = [];
    for (let round = 0; round < 40; round += 1) {
      const session = make();
      await refuse(session);
      while (isWaiting && commandsOf(session).length) await wait(10);
      try {
        rmSync(session.folder, { recursive: true, force: true });
      } catch (error) {
        codes.push((error as NodeJS.ErrnoException).code);
      }
      await wait(600);
      rmSync(session.folder, { recursive: true, force: true });
    }
    assert.deepEqual(codes, []);
  });
}
