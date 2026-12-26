import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Processes } from "../../core/ports/processes.ts";

const { PATH: processPath } = process.env;
const run = promisify(execFile);
const longestWait = 5000;

export function createProcesses(command = "ps", timeLimit = longestWait): Processes {
  return {
    startOf: async (process) => {
      // ps ends with an error when nobody has this number.
      const output = await run(command, ["-o", "lstart=", "-p", String(process)], { timeout: timeLimit, killSignal: "SIGKILL", env: { PATH: processPath, LC_ALL: "C", TZ: "UTC" } }).then(({ stdout }) => stdout, () => "");
      const start = Date.parse(`${output.trim()} UTC`);
      return Number.isNaN(start) ? null : start;
    },
  };
}
