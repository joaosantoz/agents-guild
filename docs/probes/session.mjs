import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, realpathSync, rmSync } from "node:fs";

export const pause = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export function privateSession(program) {
  const root = realpathSync(mkdtempSync("/tmp/hc-probe."));
  ["home", "state", "run"].forEach((name) => mkdirSync(`${root}/${name}`, { mode: 0o700 }));
  const environment = { HOME: `${root}/home`, XDG_STATE_HOME: `${root}/state`, XDG_RUNTIME_DIR: `${root}/run`, HC_SESSION: "probe", PATH: process.env.PATH, TERM: "xterm-256color", SHELL: "/bin/sh" };
  const run = (...options) => {
    try {
      return JSON.parse(execFileSync(program, options, { env: environment, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }));
    } catch (error) {
      return { failure: JSON.parse(error.stderr).error.kind, exitCode: error.status };
    }
  };
  const killEverything = () => {
    const { pid, holder } = run("server", "status");
    const programs = run("ls", "--json").terminals.map(({ address }) => run("get", "--json", address).pid).filter(Boolean);
    [pid, holder.pid, ...programs].forEach((target) => process.kill(target, "SIGKILL"));
  };
  const end = () => {
    run("server", "stop");
    rmSync(root, { recursive: true });
  };
  return { root, environment, run, killEverything, end };
}
