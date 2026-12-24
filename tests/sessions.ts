import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { HcOptions } from "../server/adapters/hc/command.ts";

export type Session = {
  readonly folder: string;
  readonly options: HcOptions;
  readonly servers: (() => Promise<unknown>)[];
  readonly run: (...options: readonly string[]) => string;
};

function sessionOf(folder: string, options: HcOptions): Session {
  return { folder, options, servers: [], run: (...parts) => execFileSync(options.command, parts, { env: options.environment, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }) };
}

const endServers = async ({ servers }: Session): Promise<void> => void (await Promise.all(servers.map((end) => end())));

export function fakeSession(context: TestContext): Session {
  const folder = realpathSync(mkdtempSync("/tmp/agents-guild-"));
  const session = sessionOf(folder, { command: `${folder}/hc`, environment: { PATH: process.env.PATH, FAKE_HC_FOLDER: folder } });
  context.after(async () => {
    await endServers(session);
    rmSync(folder, { recursive: true, force: true });
  });
  symlinkSync(fileURLToPath(new URL("fakes/hc.ts", import.meta.url)), `${folder}/hc`);
  symlinkSync(fileURLToPath(new URL("fakes/coder.ts", import.meta.url)), `${folder}/coder`);
  return session;
}

export function commandsOf({ folder }: Session): readonly string[] {
  const programs = [`${folder}/hc `, `${folder}/coder `];
  return execFileSync("ps", ["-A", "-ww", "-o", "args="], { encoding: "utf8" }).split("\n").flatMap((line) => programs.filter((program) => line.includes(program)).map((program) => line.slice(line.indexOf(program) + folder.length + 1)));
}

export function processesOf({ folder }: Session, pid: number): string {
  const lines = execFileSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,stat=,args="], { encoding: "utf8" }).split("\n");
  return `, with these processes of ${folder} or ${pid}:\n${lines.filter((line) => line.includes(folder) || line.trim().startsWith(`${pid} `)).join("\n")}`;
}

export function answers(session: Session, answer: { readonly output?: string; readonly errorOutput?: string; readonly code?: number; readonly waits?: boolean }): void {
  writeFileSync(`${session.folder}/answer`, JSON.stringify(answer));
}

export function realHc(): string | null {
  try {
    return execFileSync("/bin/sh", ["-c", "command -v hc"], { encoding: "utf8" }).trim();
  } catch {
    return null;
  }
}

export function privateSession(context: TestContext, command: string): Session {
  const folder = realpathSync(mkdtempSync("/tmp/agents-guild-"));
  ["home", "state", "run"].forEach((name) => mkdirSync(`${folder}/${name}`, { mode: 0o700 }));
  const environment = { HOME: `${folder}/home`, XDG_STATE_HOME: `${folder}/state`, XDG_RUNTIME_DIR: `${folder}/run`, HC_SESSION: "test", PATH: process.env.PATH, TERM: "xterm-256color", SHELL: "/bin/sh" };
  const session = sessionOf(folder, { command, environment });
  context.after(async () => {
    await endServers(session);
    session.run("server", "stop");
    rmSync(folder, { recursive: true });
  });
  return session;
}

export async function until(isTrue: () => boolean, stillThere = () => ""): Promise<void> {
  const limit = Date.now() + 8000;
  while (!isTrue()) {
    if (Date.now() > limit) throw new Error(`waited too long${stillThere()}`);
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}
