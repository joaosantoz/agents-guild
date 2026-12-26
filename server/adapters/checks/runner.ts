import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { CheckEnd, CheckProcess, CheckResult, CheckRunner } from "../../core/ports/checks.ts";
import { createEnding, oursIn } from "./ending.ts";
import type { KeeperMessage, KeeperRequest } from "./keeper.ts";
import { linesOf } from "./lines.ts";
import { groupOf, readPrograms } from "./table.ts";

export type RunnerOptions = { readonly environment: NodeJS.ProcessEnv; readonly limitMilliseconds?: number; readonly graceMilliseconds?: number };

const keeper = fileURLToPath(new URL("keeper.ts", import.meta.url));
const longestCheck = 10 * 60_000;
const grace = 5000;
const passedOn = /^(?:HOME|PATH|USER|LOGNAME|SHELL|TMPDIR|LANG|LC_[A-Z]+)$/;

export const environmentOf = (environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(environment).filter(([name]) => passedOn.test(name)));

const without = (kind: Exclude<CheckEnd["kind"], "failed" | "signal">): CheckResult => ({ end: { kind }, output: "", left: 0 });

function identityOf(folder: string): string | null {
  try {
    const path = realpathSync.native(folder);
    const { ino, isDirectory } = { ino: statSync(path, { bigint: true }).ino, isDirectory: statSync(path).isDirectory() };
    return isDirectory ? `${ino} ${path}` : null;
  } catch {
    return null;
  }
}

function isAlive(program: CheckProcess): boolean {
  try {
    return groupOf(readPrograms(), program).length > 0;
  } catch {
    return true;
  }
}

async function endWithoutKeeper(program: CheckProcess, graceMilliseconds: number): Promise<number | null> {
  try {
    return await createEnding(program, oursIn(readPrograms(), [process.pid]), () => false)(graceMilliseconds);
  } catch {
    return null;
  }
}

export function createCheckRunner({ environment, limitMilliseconds = longestCheck, graceMilliseconds = grace }: RunnerOptions): CheckRunner {
  const clean = environmentOf(environment);

  return {
    path: clean["PATH"] ?? "",
    limitMilliseconds,
    identityOf,
    isRepository: (folder) => existsSync(join(folder, ".git")),
    isAlive,

    run: ({ command, folder, folderIdentity }, save) => {
      if (identityOf(folder) !== folderIdentity) return { ended: Promise.resolve(without("folderChanged")), stop: () => undefined };
      // Without a free descriptor, Node gives a child without its streams.
      const child: ChildProcess = spawn(process.execPath, [keeper], { env: clean, detached: true, stdio: ["pipe", "pipe", "ignore"] });
      const write = (word: string) => void child.stdin?.write(`${word}\n`);
      const stop = () => void child.stdin?.end();
      child.stdin?.on("error", () => undefined);

      const failed = new Promise<CheckResult>((resolve) => void child.once("error", () => resolve(without("notStarted"))));
      const followed = async (): Promise<CheckResult> => {
        if (!child.stdout) return failed;
        let saved: CheckProcess | null = null;
        for await (const line of linesOf(child.stdout)) {
          const message = JSON.parse(line) as KeeperMessage;
          if (message.kind === "ended") return { end: message.end, output: message.output, left: message.left };
          save(message.process);
          saved = message.process;
          write("go");
        }
        return { ...without("cut"), left: saved === null ? 0 : await endWithoutKeeper(saved, graceMilliseconds) };
      };
      const ended = Promise.race([failed, followed()]).finally(stop);
      write(JSON.stringify({ command, folder, limitMilliseconds, graceMilliseconds } satisfies KeeperRequest));
      return { ended, stop };
    },
  };
}
