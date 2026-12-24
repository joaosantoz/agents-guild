import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { basename, dirname } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

export type Opened = { readonly folder: string; readonly test: string; readonly privateHc: string | null };

const mostRounds = 4;
const pauseMilliseconds = 300;

export const environmentOf = (folder: string) => ({
  HOME: `${folder}/home`,
  XDG_STATE_HOME: `${folder}/state`,
  XDG_RUNTIME_DIR: `${folder}/run`,
  HC_SESSION: "test",
  PATH: process.env.PATH,
  TERM: "xterm-256color",
  SHELL: "/bin/sh",
});

export function isSessionFolder(folder: string): boolean {
  if (dirname(folder) !== realpathSync("/tmp") || !/^agents-guild-[A-Za-z0-9]{6}$/.test(basename(folder)) || folder.endsWith("/")) return false;
  return lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() ?? false;
}

export const hasPrivateHc = (folder: string): boolean => existsSync(`${folder}/run/herdr-core/test.sock`);

function programsOf(folder: string): readonly number[] {
  const program = new RegExp(`/server/main\\.ts ${folder}/config\\.json\\s*$|^\\s*\\d+ (\\S*/)?node ${folder}/(hc|coder)( |$)`);
  const lines = execFileSync("ps", ["-A", "-ww", "-o", "pid=,args="], { encoding: "utf8" }).split("\n");
  return lines.filter((line) => program.test(line)).map((line) => Number.parseInt(line, 10));
}

function attempt(action: () => unknown): void {
  try {
    action();
  } catch {
    return;
  }
}

// It ends only the server, the false programs and the private hc of these folders, and removes nothing.
export async function endLeft(opened: readonly Opened[]): Promise<void> {
  for (let round = 0; round < mostRounds; round += 1) {
    const sessions = opened.filter(({ folder }) => isSessionFolder(folder));
    const programs = sessions.flatMap(({ folder }) => programsOf(folder));
    const running = sessions.filter(({ folder }) => hasPrivateHc(folder));
    if (!programs.length && !running.length) return;
    programs.forEach((pid) => attempt(() => process.kill(pid, round < 2 ? "SIGTERM" : "SIGKILL")));
    await wait(pauseMilliseconds);
    running.forEach(({ folder, privateHc }) => privateHc && attempt(() => execFileSync(privateHc, ["server", "stop"], { env: environmentOf(folder), stdio: "ignore", timeout: 5000 })));
    await wait(pauseMilliseconds);
  }
}
