import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, type AddressInfo } from "node:net";
import { once } from "node:events";
import test, { type TestContext } from "node:test";
import { WebSocket } from "ws";
import type { ApplicationState } from "../contract/state.ts";
import { rowsOf } from "../web/agents/rows.ts";
import { endProcess, isAlive } from "./processes.ts";
import { configure, endChild, freePort, onFreePort, outputWith, root, run } from "./running.ts";
import { commandsOf, fakeSession, privateSession, realHc, type Session, until } from "./sessions.ts";

const coder = { url: "https://coder.example.com", command: `${root}tests/fakes/coder.ts` };
const hc = realHc();
const statusCommand = (state: string) => `printf '\\033]7501;state=${state}:app=droid\\033\\\\'`;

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

async function runWithWorkspace(context: TestContext, session: Session, stopping: object, configuration: object = {}) {
  const answer = (command: string, value: object) => writeFileSync(`${session.folder}/coder-${command}`, JSON.stringify(value));
  answer("whoami", { output: JSON.stringify([{ url: coder.url }]) });
  answer("list", { output: JSON.stringify([{ name: "example", latest_build: { status: "running" } }]) });
  answer("stop", stopping);
  writeFileSync(`${session.folder}/machines`, `${JSON.stringify({ name: "coder.example", state: "connected" })}\n`);
  const server = await run(context, session, { coder: { ...coder, command: `${session.folder}/coder` }, ...configuration });
  const post = async (path: string, body: object) => {
    const response = await fetch(`${server.origin}${path}`, { method: "POST", headers: { Origin: server.origin, Authorization: `Bearer ${server.token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const text = await response.text();
    return { status: response.status, code: text && JSON.parse(text).error?.code };
  };
  const commands = () => readFileSync(`${session.folder}/coder-arguments`, "utf8");
  await until(() => server.states.at(-1)?.workspaces[0]?.acceptsTasks === true);
  return { ...server, post, commands };
}

test("a workspace is turned off only with the agents that were seen, and the end of the server ends its commands of coder", async (context) => {
  const session = fakeSession(context);
  const { states, stop, post, commands } = await runWithWorkspace(context, session, { waits: true });
  const refused = [await post("/api/workspaces/example/stop", {}), await post("/api/workspaces/example/stop", { agentsSeen: [{}] }), await post("/api/workspaces/other/stop", { agentsSeen: [] }), await post("/api/workspaces/example/start", {})];
  assert.deepEqual(refused.map(({ status }) => status), [400, 400, 404, 409]);
  assert.equal((await post("/api/workspaces/example/stop", { agentsSeen: [] })).status, 202);
  await until(() => states.at(-1)?.workspaces[0]?.state === "stopping" && commands().includes(`["stop","example","--yes"]`));
  await until(() => commandsOf(session).includes("coder stop example --yes"));
  assert.equal(await stop("SIGTERM"), 0);
});

test("a workspace isn't turned off while a task is being created in it, and a workspace that stops accepts no task", async (context) => {
  const session = fakeSession(context);
  const repositories = [{ name: "example", path: "/example", worktreeRoot: "/trees", defaultBase: "main" }];
  const { post, commands } = await runWithWorkspace(context, session, { waits: true }, { repositories });
  const task = (id: number) => post("/api/tasks", { id: `${id}`.padStart(36, "0"), machine: "coder.example", repository: "example", baseReference: "main", branch: "fix", agent: "droid", prompt: "Example" });
  writeFileSync(`${session.folder}/hold-exec`, "hold\n");
  const creating = task(1);
  await until(() => readFileSync(`${session.folder}/arguments`, "utf8").includes(`"exec"`));
  assert.deepEqual(await post("/api/workspaces/example/stop", { agentsSeen: [] }), { status: 409, code: "creating_task" });
  assert.equal(commands().includes(`["stop"`), false);
  rmSync(`${session.folder}/hold-exec`);
  assert.equal((await creating).code, "task_failed");
  assert.equal((await post("/api/workspaces/example/stop", { agentsSeen: [] })).status, 202);
  assert.equal((await task(2)).status, 409);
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

function copyOfApp(session: Session): string {
  const app = `${session.folder}/app`;
  ["server", "contract", "package.json"].forEach((name) => cpSync(`${root}${name}`, `${app}/${name}`, { recursive: true }));
  ["node_modules", "dist"].forEach((name) => symlinkSync(`${root}${name}`, `${app}/${name}`));
  return app;
}

function appThatStops(session: Session, how: string, longestStop = "10_000"): string {
  const app = copyOfApp(session);
  const text = readFileSync(`${app}/server/main.ts`, "utf8");
  const changed = text.replace("longestStop = 10_000", `longestStop = ${longestStop}`).replace("    longWaits?.stop();\n", `    longWaits?.stop();\n    console.error("stopping");\n    ${how}\n`);
  assert.ok(changed.includes(how) && changed.includes(`longestStop = ${longestStop};`));
  writeFileSync(`${app}/server/main.ts`, changed);
  return `${app}/server/main.ts`;
}

const waitFor = (milliseconds: number) => `await new Promise((resolve) => setTimeout(resolve, ${milliseconds}));`;

test("several signals in a row make one stop, which ends as it should", async (context) => {
  const session = fakeSession(context);
  const { child, stop, log } = await run(context, session, {}, appThatStops(session, waitFor(700)));
  const stopped = stop("SIGINT");
  await until(() => log().includes("stopping"));
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP", "SIGINT"] as const) child.kill(signal);
  assert.equal(await stopped, 0);
  assert.equal(log().split("stopping").length, 2);
  assert.ok(!log().includes("didn't stop"));
});

test("a stop that hangs ends with a signal that comes after the limit, and says so", async (context) => {
  const session = fakeSession(context);
  const { child, stop, log } = await run(context, session, {}, appThatStops(session, waitFor(60_000), "500"));
  const stopped = stop("SIGINT");
  await until(() => log().includes("stopping"));
  child.kill("SIGINT");
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal(child.exitCode, null);
  child.kill("SIGINT");
  assert.equal(await stopped, 1);
  assert.match(log(), /The server didn't stop in 0.5 seconds and was ended\. A message .* not confirmed\./);
});

test("the end of the server ends the commands of hc that read, and lets one that creates something go on", async (context) => {
  const session = fakeSession(context);
  const repositories = [{ name: "example", path: "/example", worktreeRoot: "/trees", defaultBase: "main" }];
  const { post, stop } = await runWithWorkspace(context, session, {}, { repositories });
  ["exec", "machine"].forEach((command) => writeFileSync(`${session.folder}/hold-${command}`, "hold\n"));
  appendFileSync(`${session.folder}/events`, `${JSON.stringify({ type: "missed" })}\n`);
  const lost = assert.rejects(post("/api/tasks", { id: "0".repeat(36), machine: "coder.example", repository: "example", baseReference: "main", branch: "fix", agent: "droid", prompt: "Example" }));
  const running = () => commandsOf(session).map((line) => line.split(" ")[1]).toSorted();
  await until(() => ["exec", "machine"].every((command) => running().includes(command)));
  assert.equal(await stop("SIGTERM", () => running().every((command) => command === "exec")), 0);
  assert.deepEqual(running(), ["exec"]);
  await lost;
  rmSync(`${session.folder}/hold-exec`);
  await until(() => running().length === 0);
});

test("a test that ends at once ends its server before the folder of its false hc is removed", async (context) => {
  const seen: boolean[] = [];
  let folder = "";
  await context.test("the test that ends", (inner) => {
    const session = fakeSession(inner);
    folder = session.folder;
    session.servers.push(async () => void seen.push(existsSync(folder)));
  });
  assert.deepEqual([seen, existsSync(folder)], [[true], false]);
});

test("a test can end as soon as its server runs, but a server that cuts the connection of the page fails it", async (context) => {
  await context.test("the test that ends", async (inner) => void (await run(inner, fakeSession(inner))));
  const session = fakeSession(context);
  const app = copyOfApp(session);
  const text = readFileSync(`${app}/server/http/server.ts`, "utf8");
  const changed = text.replace("    webSockets.handleUpgrade(", "    if (Date.now()) return void socket.destroy();\n    webSockets.handleUpgrade(");
  assert.notEqual(changed, text);
  writeFileSync(`${app}/server/http/server.ts`, changed);
  await assert.rejects(run(context, session, {}, `${app}/server/main.ts`), { code: "ECONNRESET" });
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
  endProcess(first, "SIGKILL");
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
  assert.equal(failure(session, missing), `There is no configuration in ${missing}. The README has an example. To use another file: npm start -- /path/to/config.json\n`);
  assert.equal(existsSync(missing), false);
  assert.match(failure(session, configure(session, { port: "x" })), /config\.json: port: must be/);
  assert.match(failure(session, configure(session, { agents: { other: ["other"] } })), /agents\.other: isn't an agent.*droid, devin, claude or antigravity/);
  const used = createServer().listen(0, "127.0.0.1");
  context.after(() => used.close());
  await once(used, "listening");
  assert.match(failure(session, configure(session, { port: (used.address() as AddressInfo).port })), /^port: \d+ is in use/);
});

test("the start says which files it read, and warns once of a shared file that others can change", async (context) => {
  const session = fakeSession(context);
  const [shared, local] = [`${session.folder}/config.json`, `${session.folder}/config.local.json`];
  configure(session, {});
  chmodSync(shared, 0o664);
  const { port, child, output, log } = await onFreePort(async (free) => {
    writeFileSync(local, JSON.stringify({ port: free }), { mode: 0o600 });
    const started = spawn(process.execPath, [`${root}server/main.ts`, shared], { env: session.options.environment, stdio: ["ignore", "pipe", "pipe"] });
    session.servers.push(() => endChild(started));
    context.after(() => endChild(started));
    let problems = "";
    started.stderr.on("data", (data) => void (problems += data));
    return { port: free, child: started, output: await outputWith(started, "Configuration: "), log: () => problems };
  });
  assert.deepEqual(output.replace(/#token=\S+/, "#token=").split("\n"), [`Open http://127.0.0.1:${port}/#token=`, `Configuration: ${shared} and ${local}`, ""]);
  assert.equal(log().split("chooses the programs that the app runs").length, 2);
  await endChild(child);
  writeFileSync(local, JSON.stringify({ agents: { other: ["other"] } }));
  assert.ok(failure(session, shared).includes(`${local}: agents.other: isn't an agent`));
});

test("a start gives a bot its own copy of an image that an earlier version shared with it", async (context) => {
  const session = fakeSession(context);
  const [saved, ofBot] = ["saved", "bots/1"].map((name) => `${session.folder}/team/images/${name}`) as [string, string];
  [saved, ofBot].forEach((folder) => mkdirSync(folder, { recursive: true, mode: 0o700 }));
  const id = "00000000-0000-4000-8000-000000000001";
  writeFileSync(`${saved}/${id}`, "image");
  linkSync(`${saved}/${id}`, `${ofBot}/${id}.png`);
  chmodSync(`${session.folder}/team`, 0o700);
  await run(context, session, { team: { folder: `${session.folder}/team` } });
  await until(() => statSync(`${saved}/${id}`).nlink === 1);
  assert.equal(readFileSync(`${ofBot}/${id}.png`, "utf8"), "image");
});

test("the server of a team owns its database, makes the copy of the day and closes it at the end", async (context) => {
  const session = fakeSession(context);
  const folder = `${session.folder}/team`;
  const { stop, states } = await run(context, session, { team: { folder } });
  await until(() => states.at(-1)?.terminals === "connected" && readdirSync(`${folder}/copies`).some((name) => /^team-[\d-]+\.db$/.test(name)));
  assert.equal(failure(session, configure(session, { port: await freePort(), team: { folder } })), "team.folder: Another server already runs this team\n");
  assert.equal(await stop("SIGTERM"), 0);
  assert.deepEqual(readdirSync(folder).toSorted(), ["bin", "copies", "images", "owner.db", "search.db", "team.db"]);
});

test("a folder of the team that others can open stops the start", async (context) => {
  const session = fakeSession(context);
  mkdirSync(`${session.folder}/open`);
  chmodSync(`${session.folder}/open`, 0o755);
  assert.match(failure(session, configure(session, { port: await freePort(), team: { folder: `${session.folder}/open` } })), /^team\.folder: Other users can open .*chmod 700/);
});

test("a folder that is too long for the socket stops the start, and nothing is created", async (context) => {
  const session = fakeSession(context);
  const folder = `${session.folder}/${"x".repeat(100)}`;
  assert.match(failure(session, configure(session, { port: await freePort(), team: { folder } })), /^team\.folder: .* bytes too long for the socket/);
  assert.equal(existsSync(folder), false);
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

(["SIGTERM", "SIGKILL"] as const).forEach((signal) => {
  test(`real hc: ${signal} of the server ends its attach and no agent, and what was typed isn't in the log`, { skip: hc === null && "hc isn't installed" }, async (context) => {
    const session = privateSession(context, hc ?? "");
    const { address } = JSON.parse(session.run("run", "--bg", "--json", "--no-parent", "--", "/bin/cat"));
    const record = () => JSON.parse(session.run("get", "--json", address));
    const { child, origin, token, stop, log } = await run(context, session);
    const socket = new WebSocket(`${origin.replace("http", "ws")}/api/terminals/${address}/${record().created_ms}`, ["agents-guild", `token.${token}`], { origin });
    let screen = "";
    socket.on("open", () => socket.send(JSON.stringify({ type: "resize", columns: 80, rows: 24 })));
    socket.on("message", (data) => {
      const text = String(data);
      screen += text;
      if (text.includes("\u001b[c")) socket.send(JSON.stringify({ type: "input", data: "\u001b[?1;2c", beat: 0 }));
    });
    await until(() => screen.includes("\u001b[2J"));
    socket.send(JSON.stringify({ type: "ping" }));
    await until(() => screen.includes('"type":"beat"'));
    socket.send(JSON.stringify({ type: "input", data: "private words\r", beat: 1 }));
    await until(() => screen.includes("private words"));
    const attach = Number(execFileSync("ps", ["-A", "-o", "pid=,ppid=,args="], { encoding: "utf8" }).split("\n").map((line) => line.trim().split(/\s+/)).find(([, parent, ...command]) => parent === String(child.pid) && command.includes("attach"))?.[0]);
    assert.ok(isAlive(attach));
    const stopping = stop(signal);
    await once(child, "exit");
    session.run("label", address, "test=1");
    await stopping;
    await until(() => !isAlive(attach));
    assert.equal(record().state, "live");
    assert.doesNotMatch(log(), /private/);
  });
});

test("real hc: a message goes once to an agent that this server saw start, waits while it works, and Stop presses Esc", { skip: hc === null && "hc isn't installed" }, async (context) => {
  const session = privateSession(context, hc ?? "");
  const stand = `${session.folder}/droid`;
  const takesOneMessage = `dd bs=1 count=14 of="$1" 2>/dev/null\n${statusCommand("working")}\nexec dd bs=1 >> "$1" 2>/dev/null`;
  writeFileSync(stand, `#!/bin/sh\nstty raw -echo\n${statusCommand("idle")}\n${takesOneMessage}\n`);
  chmodSync(stand, 0o755);
  const start = (name: string) => String(JSON.parse(session.run("run", "--bg", "--json", "--no-parent", `--name=${name}`, "--", stand, `${session.folder}/${name}`)).address);
  const received = (name: string) => (existsSync(`${session.folder}/${name}`) ? readFileSync(`${session.folder}/${name}`, "utf8") : "");
  const earlier = start("earlier");
  const { origin, token, states } = await run(context, session, { agents: { droid: [stand] } });
  await until(() => states.at(-1)?.agents.length === 1);
  const later = start("later");
  const agentAt = (address: string) => states.at(-1)?.agents.find((agent) => agent.address === address);
  await until(() => agentAt(later)?.status === "idle" && agentAt(earlier)?.status === "idle");
  assert.deepEqual([agentAt(earlier)?.heldBecause, agentAt(later)?.heldBecause], ["serverStarted", null]);
  const post = async (address: string, action: string, body: object = {}) => {
    const createdAtMilliseconds = agentAt(address)?.createdAtMilliseconds;
    const response = await fetch(`${origin}/api/agents/${address}/${action}`, { method: "POST", headers: { Origin: origin, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ createdAtMilliseconds, ...body }) });
    return response.status === 204 ? null : JSON.parse(await response.text()).kind;
  };
  const message = { id: "00000000-0000-4000-8000-000000000001", text: "example words" };
  assert.equal(await post(earlier, "messages", message), "refused");
  assert.equal(await post(later, "messages", { ...message, text: "a\u001b[201~b" }), "refused");
  assert.deepEqual(await Promise.all([post(later, "messages", message), post(later, "messages", message)]), ["sent", "sent"]);
  await until(() => received("later").includes("\r"));
  assert.equal(received("later").split("example words").length, 2);
  assert.equal(received("earlier"), "");
  await until(() => agentAt(later)?.status === "working");
  assert.equal(await post(later, "messages", { ...message, id: "00000000-0000-4000-8000-000000000002" }), "waiting");
  assert.equal(await post(later, "stop"), "pressed");
  await until(() => agentAt(later)?.heldBecause === "stopped" && received("later").endsWith("\u001b"));
  assert.equal(received("later").split("example words").length, 2);
});

test("real hc: no key typed while the link to a machine is frozen reaches it, and the page is told", { skip: hc === null && "hc isn't installed" }, async (context) => {
  // The first one opened closes first. A near that is still open connects again, and that starts far again.
  const near = privateSession(context, hc ?? "");
  const far = privateSession(context, hc ?? "");
  const frozen = `${near.folder}/frozen`;
  const variables = Object.entries(far.options.environment).map(([name, value]) => `${name}='${value}'`);
  writeFileSync(`${near.folder}/via.sh`, `#!/bin/sh\nexec env -i ${variables.join(" ")} '${process.execPath}' '${root}tests/fakes/link.ts' '${frozen}' "$1"\n`);
  chmodSync(`${near.folder}/via.sh`, 0o755);
  const got = `${far.folder}/got`;
  const { address } = JSON.parse(far.run("run", "--bg", "--json", "--no-parent", "--", "/bin/sh", "-c", `stty raw -echo; echo ready; exec dd bs=1 of=${got}`));
  near.run("machine", "add", "--via", `${near.folder}/via.sh`, "--name", "far", "--session", "test", "--json");
  const received = () => (existsSync(got) ? readFileSync(got, "utf8") : "");
  const terminal = () => JSON.parse(near.run("get", "--json", `far/${address}`));
  const { origin, token } = await run(context, near);
  const socket = new WebSocket(`${origin.replace("http", "ws")}/api/terminals/${encodeURIComponent(`far/${address}`)}/${terminal().created_ms}`, ["agents-guild", `token.${token}`], { origin });
  let screen = "";
  let beat = 0;
  const lost: string[] = [];
  socket.on("open", () => socket.send(JSON.stringify({ type: "resize", columns: 80, rows: 24 })));
  socket.on("message", (data) => {
    const text = String(data);
    if (!text.startsWith("{")) return void (screen += text);
    const notice = JSON.parse(text);
    if (notice.type === "beat") beat = notice.number;
    if (notice.type === "notSent") lost.push(notice.keys);
  });
  const type = async (keys: string) => {
    const before = beat;
    socket.send(JSON.stringify({ type: "ping" }));
    await until(() => beat > before);
    socket.send(JSON.stringify({ type: "input", data: keys, beat }));
  };
  await until(() => screen.includes("ready"));
  await type("a");
  await until(() => received() === "a");
  writeFileSync(frozen, "");
  await new Promise((resolve) => setTimeout(resolve, 2500));
  await type("b");
  await until(() => lost.join("") === "b");
  socket.send(JSON.stringify({ type: "seen" }));
  await type("\r");
  await until(() => lost.join("") === "b\r");
  rmSync(frozen);
  await new Promise((resolve) => setTimeout(resolve, 500));
  socket.send(JSON.stringify({ type: "seen" }));
  await type("c");
  await until(() => received().endsWith("c"));
  assert.equal(received(), "ac");
});

test("real hc: a menu opened with Enter holds the message box, and a turn that begins with Enter doesn't", { skip: hc === null && "hc isn't installed" }, async (context) => {
  const session = privateSession(context, hc ?? "");
  const stand = `${session.folder}/droid`;
  writeFileSync(stand, `#!/bin/sh\nstty -echo\n${statusCommand("idle")}\nwhile IFS= read -r line; do\n  echo "$line" >> ${session.folder}/lines\n  case "$line" in look*|*example*) ${statusCommand("working")}; sleep 0.3; ${statusCommand("idle")};; esac\ndone\n`);
  chmodSync(stand, 0o755);
  const { origin, token, states } = await run(context, session, { agents: { droid: [stand] } });
  await until(() => states.at(-1)?.terminals === "connected");
  const { address } = JSON.parse(session.run("run", "--bg", "--json", "--no-parent", "--", stand));
  const agent = () => states.at(-1)?.agents.find((each) => each.address === address);
  await until(() => agent()?.status === "idle");
  assert.equal(agent()?.heldBecause, null);
  const createdAtMilliseconds = agent()?.createdAtMilliseconds;
  const socket = new WebSocket(`${origin.replace("http", "ws")}/api/terminals/${address}/${createdAtMilliseconds}`, ["agents-guild", `token.${token}`], { origin });
  let screen = "";
  socket.on("open", () => socket.send(JSON.stringify({ type: "resize", columns: 80, rows: 24 })));
  socket.on("message", (data) => {
    screen += String(data);
    if (String(data).includes("\u001b[c")) socket.send(JSON.stringify({ type: "input", data: "\u001b[?1;2c", beat: 0 }));
  });
  await until(() => screen.includes("\u001b[2J"));
  socket.send(JSON.stringify({ type: "ping" }));
  await until(() => screen.includes('"type":"beat"'));
  const type = (text: string) => [...text].forEach((data) => socket.send(JSON.stringify({ type: "input", data, beat: 1 })));
  const lines = () => (existsSync(`${session.folder}/lines`) ? readFileSync(`${session.folder}/lines`, "utf8") : "");
  const send = async (id: number) => {
    const response = await fetch(`${origin}/api/agents/${address}/messages`, { method: "POST", headers: { Origin: origin, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ id: `${id}`.padStart(36, "0"), createdAtMilliseconds, text: "example" }) });
    return JSON.parse(await response.text());
  };
  const hasWorked = (since: number) => states.slice(since).some(({ agents }) => agents.some((each) => each.address === address && each.status === "working"));
  type("look\r");
  await until(() => hasWorked(0) && lines() === "look\n" && agent()?.status === "idle" && agent()?.heldBecause === null);
  type("/model\r");
  await until(() => lines() === "look\n/model\n" && agent()?.heldBecause === "typedText");
  assert.deepEqual(await send(1), { kind: "refused", reason: "The terminal may have typed text or an open menu. Nothing was typed." });
  await new Promise((resolve) => setTimeout(resolve, 2100));
  const since = states.length;
  type("look again\r");
  await until(() => hasWorked(since) && lines().endsWith("look again\n") && agent()?.status === "idle" && agent()?.heldBecause === null);
  assert.equal((await send(2)).kind, "sent");
  await until(() => lines().endsWith("example\n"));
  assert.equal(lines(), "look\n/model\nlook again\nexample\n");
});
