import assert from "node:assert/strict";
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import type { ApplicationState } from "../contract/state.ts";
import { endAll, isAlive } from "./processes.ts";
import { commandsOf, processesOf, type Session, until } from "./sessions.ts";

export const root = fileURLToPath(new URL("../", import.meta.url));

export async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  return port;
}

// Another program can take the port between the moment it is chosen and the moment the server opens it.
export async function onFreePort<Value>(start: (port: number) => Promise<Value>, choosePort = freePort, attempts = 3): Promise<Value> {
  const port = await choosePort();
  return start(port).catch((error: unknown) => {
    if (attempts === 1 || !(error instanceof Error) || !error.message.includes(`port: ${port} is in use by another program.`)) throw error;
    return onFreePort(start, choosePort, attempts - 1);
  });
}

// What a program wrote when it has this part. If it ends before, the error says what it wrote as a problem.
export async function outputWith(child: ChildProcess, part: string): Promise<string> {
  let output = "";
  let log = "";
  let isOver = false;
  child.stdout?.on("data", (data) => void (output += data));
  child.stderr?.on("data", (data) => void (log += data));
  child.once("close", () => void (isOver = true));
  await until(() => output.includes(part) || isOver, () => `, and the program wrote: ${log}`);
  assert.ok(output.includes(part), `the program ended with code ${child.exitCode}: ${log}`);
  return output;
}

const endsWithin = 4000;

export async function endChild(child: ChildProcess, limit = endsWithin): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = once(child, "exit");
  const timer = setTimeout(() => child.kill("SIGKILL"), limit);
  child.kill("SIGTERM");
  await exited;
  clearTimeout(timer);
}

// A test whose rule is broken must fail and end, so it leaves none of these processes alive.
export async function endLeftovers(pids: Iterable<number>, limit = endsWithin): Promise<void> {
  const all = [...pids];
  const last = Date.now() + limit;
  while (all.some(isAlive) && Date.now() < last) await new Promise((resolve) => setTimeout(resolve, 20));
  endAll(all);
}

export function configure(session: Session, configuration: object): string {
  const path = `${session.folder}/config.json`;
  writeFileSync(path, JSON.stringify({ hc: session.options.command, agents: { droid: [`${session.folder}/droid`] }, ...configuration }));
  return path;
}

export const run = (context: TestContext, session: Session, configuration: object = {}, program = `${root}server/main.ts`, choosePort = freePort) =>
  onFreePort((port) => runOn(context, session, { port, ...configuration }, program), choosePort);

async function runOn(context: TestContext, session: Session, configuration: object, program: string) {
  const path = configure(session, configuration);
  const child = spawn(process.execPath, [program, path], { env: { ...session.options.environment, FAKE_CODER_FOLDER: session.folder }, stdio: ["ignore", "pipe", "pipe"] });
  const exited = once(child, "exit");
  let output = "";
  let log = "";
  child.stdout.on("data", (data) => void (output += data));
  child.stderr.on("data", (data) => void (log += data));
  const eventsPid = () => {
    const lines = execFileSync("ps", ["-A", "-o", "pid=,ppid=,args="], { encoding: "utf8" }).split("\n").map((line) => line.trim().split(/\s+/));
    return Number(lines.find(([, parent, ...command]) => parent === String(child.pid) && command.join(" ").endsWith("events --json"))?.[0] ?? 0);
  };
  const stop = async (signal: NodeJS.Signals, areEnded = () => commandsOf(session).length === 0) => {
    let pid = 0;
    await until(() => {
      pid = eventsPid();
      return pid !== 0;
    });
    child.kill(signal);
    await until(() => child.exitCode !== null || child.signalCode !== null, () => `, and the server ${child.pid} ignored ${signal}`);
    const [code] = await exited;
    await until(() => !isAlive(pid) && areEnded(), () => processesOf(session, pid));
    return code;
  };
  const end = async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    try {
      if (output.includes("\n")) await stop("SIGTERM");
    } finally {
      child.kill("SIGKILL");
      await exited;
    }
  };
  session.servers.push(end);
  context.after(end);
  // "close" comes after the last text of a server that ended, so what it wrote is complete.
  let isOver = false;
  child.once("close", () => void (isOver = true));
  await until(() => output.includes("\n") || isOver, () => `, and the server wrote: ${log}`);
  assert.ok(output.includes("\n"), `the server ended with code ${child.exitCode}: ${log}`);
  const [, origin = "", token = ""] = /^Open (\S+)\/#token=(\S+)\nConfiguration: \S+\n$/.exec(output) ?? assert.fail(output);
  const states: ApplicationState[] = [];
  const socket = new WebSocket(`${origin.replace("http", "ws")}/api/state`, ["agents-guild", `token.${token}`], { origin });
  socket.on("message", (data) => void states.push(JSON.parse(String(data))));
  // The end of a short test would cut a connection that is still opening, and nobody would receive that error.
  await once(socket, "open");
  return { child, origin, token, states, eventsPid, stop, log: () => log, output: () => output };
}
