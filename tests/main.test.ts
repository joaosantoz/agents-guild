import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { once } from "node:events";
import test, { type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import type { ApplicationState } from "../contract/state.ts";
import { rowsOf } from "../web/agents/rows.ts";
import { fakeSession, privateSession, realHc, type Session, until } from "./sessions.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const coder = { url: "https://coder.example.com", command: `${root}tests/fakes/coder.ts` };
const hc = realHc();
const statusCommand = (state: string) => `printf '\\033]7501;state=${state}:app=droid\\033\\\\'`;

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  server.close();
  return port;
}

function isAlive(pid: number): boolean {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

function configure(session: Session, configuration: object): string {
  const path = `${session.folder}/config.json`;
  writeFileSync(path, JSON.stringify({ hc: session.options.command, agents: { droid: [`${session.folder}/droid`] }, ...configuration }));
  return path;
}

async function run(context: TestContext, session: Session, configuration: object = {}) {
  const path = configure(session, { port: await freePort(), ...configuration });
  const child = spawn(process.execPath, [`${root}server/main.ts`, path], { env: { ...session.options.environment, FAKE_CODER_FOLDER: session.folder }, stdio: ["ignore", "pipe", "pipe"] });
  const exited = once(child, "exit");
  let output = "";
  let log = "";
  child.stdout.on("data", (data) => void (output += data));
  child.stderr.on("data", (data) => void (log += data));
  await until(() => output.includes("\n"));
  const [, origin = "", token = ""] = /^Open (\S+)\/#token=(\S+)\n$/.exec(output) ?? assert.fail(output);
  const states: ApplicationState[] = [];
  const socket = new WebSocket(`${origin.replace("http", "ws")}/api/state`, ["agents-guild", `token.${token}`], { origin });
  socket.on("message", (data) => void states.push(JSON.parse(String(data))));
  const eventsPid = () => {
    const lines = execFileSync("ps", ["-A", "-o", "pid=,ppid=,args="], { encoding: "utf8" }).split("\n").map((line) => line.trim().split(/\s+/));
    return Number(lines.find(([, parent, ...command]) => parent === String(child.pid) && command.join(" ").endsWith("events --json"))?.[0] ?? 0);
  };
  const stop = async (signal: NodeJS.Signals) => {
    await until(() => eventsPid() !== 0);
    const pid = eventsPid();
    child.kill(signal);
    const [code] = await exited;
    await until(() => !isAlive(pid));
    return code;
  };
  context.after(async () => {
    if (child.exitCode === null && child.signalCode === null) await stop("SIGTERM");
  });
  return { child, origin, token, states, eventsPid, stop, log: () => log };
}

const texts = (state: ApplicationState | undefined) => rowsOf(state?.agents ?? [], new Map(), Date.now() + 5000).map(({ text }) => text);

test("a failure of coder leaves the agents on the page, and the log has no token and no address of Coder", async (context) => {
  const session = fakeSession(context);
  writeFileSync(`${session.folder}/coder-whoami`, JSON.stringify({ code: 1 }));
  session.run("run", "--name=example", "--", `${session.folder}/droid`, "Example");
  const { origin, token, states, log } = await run(context, session, { coder });
  await until(() => states.at(-1)?.coder.kind === "unavailable" && states.at(-1)?.agents.length === 1);
  assert.equal(states.at(-1)?.terminals, "connected");
  const page = await fetch(origin);
  assert.match(await page.text(), /<div id="app">/);
  await until(() => log().includes("page 200"));
  assert.ok(log().includes("/api/state 101") && !log().includes(token) && !log().includes("coder.example.com"));
});

test("a workspace is turned off only with the agents that were seen, and the end of the server ends its commands of coder", async (context) => {
  const session = fakeSession(context);
  const answer = (command: string, value: object) => writeFileSync(`${session.folder}/coder-${command}`, JSON.stringify(value));
  answer("whoami", { output: JSON.stringify([{ url: coder.url }]) });
  answer("list", { output: JSON.stringify([{ name: "example", latest_build: { status: "running" } }]) });
  answer("stop", { waits: true });
  const { origin, token, states, stop } = await run(context, session, { coder });
  await until(() => states.at(-1)?.workspaces.length === 1);
  const post = async (action: string, body: object) => (await fetch(`${origin}/api/workspaces/${action}`, { method: "POST", headers: { Origin: origin, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) })).status;
  const statuses = [await post("example/stop", {}), await post("example/stop", { agentsSeen: [{}] }), await post("other/stop", { agentsSeen: [] }), await post("example/start", {})];
  assert.deepEqual(statuses, [400, 400, 404, 409]);
  assert.equal(await post("example/stop", { agentsSeen: [] }), 202);
  await until(() => states.at(-1)?.workspaces[0]?.state === "stopping" && readFileSync(`${session.folder}/coder-arguments`, "utf8").includes(`["stop","example","--yes"]`));
  const pids = readFileSync(`${session.folder}/coder-pids`, "utf8").trim().split("\n").map(Number);
  assert.ok(pids.some(isAlive));
  assert.equal(await stop("SIGTERM"), 0);
  await until(() => !pids.some(isAlive));
});

test("Coder isn't called without its section in the configuration", async (context) => {
  const session = fakeSession(context);
  const { states } = await run(context, session);
  await until(() => states.at(-1)?.terminals === "connected");
  assert.equal(states.at(-1)?.coder.kind, "off");
  assert.equal(existsSync(`${session.folder}/coder-arguments`), false);
});

(["SIGINT", "SIGTERM", "SIGHUP"] as const).forEach((signal) => {
  test(`${signal} ends the server and its hc events`, async (context) => {
    const { states, stop } = await run(context, fakeSession(context));
    await until(() => states.at(-1)?.terminals === "connected");
    assert.equal(await stop(signal), 0);
  });
});

test("hc events ends by itself when the server is killed", async (context) => {
  const { states, stop } = await run(context, fakeSession(context));
  await until(() => states.at(-1)?.terminals === "connected");
  assert.equal(await stop("SIGKILL"), null);
});

test("real hc: an agent goes from Working to Finished, hc events recovers, and Ctrl+C leaves the agent alive", { skip: hc === null && "hc isn't installed" }, async (context) => {
  const session = privateSession(context, hc ?? "");
  writeFileSync(`${session.folder}/droid`, `#!/bin/sh\n${statusCommand("working")}\nwhile [ ! -e "${session.folder}/finish" ]; do sleep 0.1; done\n${statusCommand("done")}\nexec sleep 60\n`);
  chmodSync(`${session.folder}/droid`, 0o700);
  const { states, eventsPid, stop } = await run(context, session);
  await until(() => states.at(-1)?.terminals === "connected");
  const { address } = JSON.parse(session.run("run", "--bg", "--json", "--no-parent", "--", `${session.folder}/droid`, "Example"));
  await until(() => texts(states.at(-1)).join() === "Working");

  const first = eventsPid();
  process.kill(first, "SIGKILL");
  await until(() => states.at(-1)?.terminals === "reconnecting");
  assert.deepEqual(texts(states.at(-1)), ["Working"]);
  appendFileSync(`${session.folder}/finish`, "");
  await until(() => states.at(-1)?.terminals === "connected" && texts(states.at(-1)).join() === "Finished, review");

  const second = eventsPid();
  assert.ok(second !== first && isAlive(second));
  assert.equal(await stop("SIGINT"), 0);
  const agent = JSON.parse(session.run("get", "--json", address));
  assert.ok(agent.state === "live" && isAlive(agent.pid));
});

function failure(session: Session, path: string, main = `${root}server/main.ts`): string {
  const { status, stdout, stderr } = spawnSync(process.execPath, [main, path], { env: session.options.environment, encoding: "utf8" });
  assert.deepEqual([status, stdout], [1, ""]);
  return stderr;
}

test("a problem at the start says what to do, and nothing is created", async (context) => {
  const session = fakeSession(context);
  const missing = `${session.folder}/missing.json`;
  assert.equal(failure(session, missing), `There is no configuration in ${missing}. The README has an example.\n`);
  assert.equal(existsSync(missing), false);
  assert.match(failure(session, configure(session, { port: "x" })), /config\.json: port: must be/);
  assert.match(failure(session, configure(session, { agents: { other: ["other"] } })), /agents\.other: isn't an agent.*droid and devin/);
  const used = createServer().listen(0, "127.0.0.1");
  context.after(() => used.close());
  await once(used, "listening");
  assert.match(failure(session, configure(session, { port: (used.address() as AddressInfo).port })), /^port: \d+ is in use/);
});

test("the server of a team owns its database, makes the copy of the day and closes it at the end", async (context) => {
  const session = fakeSession(context);
  const folder = `${session.folder}/team`;
  const { stop, states } = await run(context, session, { team: { folder } });
  await until(() => states.at(-1)?.terminals === "connected" && readdirSync(`${folder}/copies`).some((name) => /^team-[\d-]+\.db$/.test(name)));
  assert.equal(failure(session, configure(session, { port: await freePort(), team: { folder } })), "team.folder: Another server already runs this team\n");
  assert.equal(await stop("SIGTERM"), 0);
  assert.deepEqual(readdirSync(folder).toSorted(), ["copies", "owner.db", "team.db"]);
});

test("a folder of the team that others can open stops the start", async (context) => {
  const session = fakeSession(context);
  mkdirSync(`${session.folder}/open`);
  chmodSync(`${session.folder}/open`, 0o755);
  assert.match(failure(session, configure(session, { port: await freePort(), team: { folder: `${session.folder}/open` } })), /^team\.folder: Other users can open .*chmod 700/);
});

test("without the team section no database is created", async (context) => {
  const session = fakeSession(context);
  const { states } = await run(context, session);
  await until(() => states.at(-1)?.terminals === "connected");
  assert.deepEqual(readdirSync(session.folder, { recursive: true }).filter((name) => /\.db|copies/.test(String(name))), []);
});

test("without the built page, the error says to build it", (context) => {
  const session = fakeSession(context);
  ["server", "contract", "package.json"].forEach((name) => cpSync(`${root}${name}`, `${session.folder}/app/${name}`, { recursive: true }));
  symlinkSync(`${root}node_modules`, `${session.folder}/app/node_modules`);
  assert.equal(failure(session, configure(session, {}), `${session.folder}/app/server/main.ts`), "The page isn't built. Run: npm run build\n");
});
