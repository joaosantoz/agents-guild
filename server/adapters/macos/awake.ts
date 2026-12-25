import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { type Awake, awakeSeconds, type Battery } from "../../core/ports/awake.ts";

const run = promisify(execFile);
const longestWait = 5000;

export function batteryIn(output: string): Battery | null {
  const percent = /\b(\d{1,3})%/.exec(output)?.[1];
  return percent === undefined ? null : { isInUse: output.includes("'Battery Power'"), percent: Number(percent) };
}

export type MacAwakeOptions = { readonly server: number; readonly caffeinate?: string; readonly pmset?: string };

export function createMacAwake({ server, caffeinate = "/usr/bin/caffeinate", pmset = "/usr/bin/pmset" }: MacAwakeOptions): Awake {
  return {
    request: () => {
      const child = spawn(caffeinate, ["-i", "-t", String(awakeSeconds), "-w", String(server)], { stdio: "ignore", env: {} });
      const ended = new Promise<"ended" | "failed">((resolve) => void child.once("error", () => resolve("failed")).once("exit", (code) => resolve(code === null || code === 0 ? "ended" : "failed")));
      return { ended, release: () => void child.kill() };
    },
    battery: () => run(pmset, ["-g", "batt"], { timeout: longestWait, killSignal: "SIGKILL", env: {} }).then(({ stdout }) => batteryIn(stdout), () => null),
  };
}
