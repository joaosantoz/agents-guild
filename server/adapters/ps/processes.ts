import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Processes } from "../../core/ports/processes.ts";

const { PATH: processPath } = process.env;
const run = promisify(execFile);
const longestWait = 5000;

export function lineOf(output: string, process: number): readonly number[] {
  const parents = new Map(output.split("\n").map((line) => line.trim().split(/\s+/).map(Number)).map(([child = 0, parent = 0]) => [child, parent]));
  const line: number[] = [];
  let next: number | undefined = process;
  while (next !== undefined && next > 1 && parents.has(next) && !line.includes(next)) {
    line.push(next);
    next = parents.get(next);
  }
  return line;
}

export function createProcesses(command = "ps", timeLimit = longestWait): Processes {
  return {
    startOf: async (process) => {
      // ps ends with an error when nobody has this number.
      const output = await run(command, ["-o", "lstart=", "-p", String(process)], { timeout: timeLimit, killSignal: "SIGKILL", env: { PATH: processPath, LC_ALL: "C", TZ: "UTC" } }).then(({ stdout }) => stdout, () => "");
      const start = Date.parse(`${output.trim()} UTC`);
      return Number.isNaN(start) ? null : start;
    },
    parents: async (process) => {
      const { stdout } = await run(command, ["-A", "-o", "pid=,ppid="], { timeout: timeLimit, killSignal: "SIGKILL", maxBuffer: 16 * 1024 * 1024 });
      return lineOf(stdout, process);
    },
  };
}
