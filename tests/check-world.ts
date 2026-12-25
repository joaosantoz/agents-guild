import assert from "node:assert/strict";
import type { TestContext } from "node:test";
import type { CheckEnd, CheckProcess, CheckRequest, CheckResult } from "../server/core/ports/checks.ts";
import { createCheckRuns } from "../server/core/team/check-runs.ts";
import type { FoundWorktree } from "../server/core/team/check-worktrees.ts";
import { complete } from "./delivering-world.ts";
import { reply, started } from "./card-world.ts";

export type Command = { readonly request: CheckRequest; readonly save: (process: CheckProcess) => void; readonly end: (end: CheckEnd, output?: string, left?: number | null) => Promise<void>; readonly fail: () => Promise<void>; wasStopped: boolean };

export const passed: CheckEnd = { kind: "passed" };
export const failedWith = (exitCode: number): CheckEnd => ({ kind: "failed", exitCode });
export const cardKey = (number = 1) => ({ project: 1, number });

// Cards of maple with a Check, whose command is only pretended.
export async function checking(context: TestContext, cards = 1, options: Parameters<typeof started>[2] = {}) {
  const world = await started(context, cards, { check: "npm test", ...options });
  const commands: Command[] = [];
  const alive = new Set<number>();
  const problems: string[] = [];
  // Tests put here what the server finds when it looks at a worktree.
  const worktrees = { find: async (_repository: string, _path: string): Promise<FoundWorktree> => ({ kind: "notAWorktree" }) };
  let looks = 0;
  let checks = createChecks();

  function createChecks() {
    return createCheckRuns({
      store: world.team().board, team: "/t/bin/guild",
      worktrees: { find: (repository, path) => worktrees.find(repository, path) },
      runner: {
        isRepository: () => false,
        path: "/bin",
        limitMilliseconds: 600_000,
        identityOf: world.identityOf,
        isAlive: ({ number }) => {
          looks += 1;
          return alive.has(number);
        },
        run: (request, save) => {
          const { promise, resolve, reject } = Promise.withResolvers<CheckResult>();
          const command: Command = {
            request,
            save,
            wasStopped: false,
            end: async (end, output = "", left = 0) => {
              resolve({ end, output, left });
              await world.settle();
            },
            fail: async () => {
              reject(new Error("no"));
              await world.settle();
            },
          };
          commands.push(command);
          return { ended: promise, stop: () => void (command.wasStopped = true) };
        },
      },
      now: () => world.clock.now,
      after: world.after,
      onChange: () => undefined,
      onError: (error) => void problems.push(error instanceof Error ? error.message : String(error)),
    });
  }

  const last = () => commands.at(-1) ?? assert.fail("no command began");
  const begins = (process = commands.length) => last().save({ number: 40_000 + process, startedAt: "now" });
  // The bot says done, its turn ends, and the server looks at the Checks.
  const done = async (text = "It works", run = 1) => {
    world.gives("done", text, { run, card: 1 });
    await world.ends(reply("Ready"), complete);
    checks.look();
  };
  const receives = async () => {
    await world.look(1);
    world.receives(1);
    await world.look(1);
  };
  const failsAndReturns = async (times: number) => {
    for (let count = 0; count < times; count += 1) {
      await done();
      await last().end(failedWith(1), `failure ${count + 1}`);
      if (count < 3) await receives();
    }
  };
  const state = () => world.rows("select state, ending from check_run order by id").map((row) => (row as readonly unknown[]).filter((part) => part !== null).join(": "));
  const runState = () => world.rows("select state from card_run order by id").flat();
  const runAgain = (changes: { readonly version?: number; readonly check?: number } = {}) => checks.runAgain(cardKey(), { version: world.read(1).version, check: world.team().board.check(cardKey())?.id ?? 0, ...changes }).kind;

  return {
    ...world, worktrees, commands, alive, problems, last, begins, done, receives, failsAndReturns, checkStates: state, runState, runAgain,
    looks: () => looks,
    checks: () => checks,
    // As when the server dies: what it kept in memory is gone.
    startsAgain: async () => {
      await world.stop();
      await world.start();
      checks = createChecks();
      checks.look();
    },
  };
}
