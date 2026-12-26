import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, connect, type Socket } from "node:net";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import test, { type TestContext } from "node:test";
import { commandPath } from "../contract/command.ts";
import { permissionPath } from "../contract/permission.ts";
import { createClaudePermissions } from "../server/adapters/claude/permission.ts";
import { createPeers, lineIn, type PeersOptions } from "../server/adapters/ps/peers.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import { createCallers } from "../server/core/team/callers.ts";
import { createPermissions } from "../server/core/team/permissions.ts";
import { openCommandSocket, socketPathOf } from "../server/http/command.ts";
import { client, nobody, sender, sessions, start, teamIn } from "./command-team.ts";
import { endAll, isAlive, processIn } from "./processes.ts";
import { until } from "./sessions.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const at = (second: number) => `Fri Dec 25 10:00:${String(second).padStart(2, "0")} 2026`;
const listOf = (peer: number | string, ...processes: readonly (readonly [process: number, parent: number, second: number])[]) => [peer, ...processes.map(([process, parent, second]) => `  ${process}   ${parent} ${at(second)}`), ""].join("\n");

test("the line has the process that opened the connection and its parents, until one that is missing", () => {
  const processes = [[1, 0, 0], [20, 1, 1], [30, 20, 2], [40, 30, 3], [50, 60, 3], [60, 50, 3], [70, 99, 3], [90, 20, 5]] as const;
  assert.deepEqual([40, 50, 70, 80].map((peer) => lineIn(listOf(peer, ...processes), 90, 0)), [[40, 30, 20], [50, 60], [70], []]);
});

const listed = (second: number) => listOf(40, [20, 1, 1], [40, 20, second], [90, 20, 15]);

test("a process that began after the connection has only a reused number", () => {
  assert.deepEqual([lineIn(listed(15), 90, 0), lineIn(listed(16), 90, 0)], [[40, 20], []]);
  // The question waited 4 seconds for its turn, so the connection arrived before 12.
  assert.deepEqual([lineIn(listed(11), 90, 4000), lineIn(listed(12), 90, 4000)], [[40, 20], []]);
});

test("a list without the number or without the process that made it isn't an answer", () => {
  for (const output of ["", "\n", listOf("", [90, 1, 1]), listOf(0, [90, 1, 1]), listOf(40, [40, 1, 1])]) assert.throws(() => lineIn(output, 90, 0));
});

async function connectionsTo(context: TestContext) {
  const path = join(temporaryFolder(context), "s");
  const arrived: Socket[] = [];
  const server = createServer((socket) => void arrived.push(socket.on("error", () => undefined))).listen(path);
  context.after(() => {
    arrived.forEach((socket) => socket.destroy());
    server.close();
  });
  await once(server, "listening");
  const next = async (count = 1) => {
    await until(() => arrived.length >= count);
    return arrived;
  };
  return { path, next };
}

test("a connection whose owner ended is of nobody, even when a child keeps it open", async (context) => {
  const { path, next } = await connectionsTo(context);
  const script = 'use Socket; socket(S, AF_UNIX, SOCK_STREAM, 0); connect(S, sockaddr_un($ARGV[0])) or die; exit 0 if fork; sleep 20;';
  const owner = spawn("/usr/bin/perl", ["-e", script, path], { stdio: "ignore" });
  await once(owner, "exit");
  const [socket] = await next();
  assert.deepEqual(await createPeers().lineOf(socket ?? assert.fail()), []);
});

const perlThat = (context: TestContext, lines: string) => {
  const path = join(temporaryFolder(context), "perl");
  writeFileSync(path, `#!/bin/sh\n${lines}\n`, { mode: 0o700 });
  return path;
};

test("the system is asked once for each connection, by a few programs at the same time", async (context) => {
  const { path, next } = await connectionsTo(context);
  const log = join(temporaryFolder(context), "log");
  const perl = perlThat(context, `echo + >> '${log}'; /bin/sleep 0.1; echo - >> '${log}'; exec /usr/bin/perl "$@"`);
  Array.from({ length: 12 }, () => connect(path));
  const peers = createPeers({ perl, most: 3 });
  const lines = await Promise.all((await next(12)).map((socket) => peers.lineOf(socket)));
  assert.deepEqual([lines.length, new Set(lines.map(([first]) => first))], [12, new Set([process.pid])]);
  const marks = readFileSync(log, "utf8").trim().split("\n");
  let running = 0;
  const counts = marks.map((mark) => (running += mark === "+" ? 1 : -1));
  assert.deepEqual([marks.length, Math.max(...counts)], [24, 3]);
});

test("a connection that closed before its turn asks nothing", async (context) => {
  const { path, next } = await connectionsTo(context);
  connect(path);
  const [socket] = await next();
  socket?.destroy();
  await assert.rejects(createPeers().lineOf(socket ?? assert.fail()), { message: "The connection closed" });
});

test("without an answer in time there is no caller, also for the connections that wait", async (context) => {
  const { path, next } = await connectionsTo(context);
  const log = join(temporaryFolder(context), "log");
  const peers = createPeers({ perl: perlThat(context, `echo $$ >> '${log}'; exec /bin/sleep 30`), most: 1, timeLimitMilliseconds: 300 });
  Array.from({ length: 3 }, () => connect(path));
  const ask = async (socket: Socket) => {
    const began = performance.now();
    const [{ status }] = await Promise.allSettled([peers.lineOf(socket)]);
    return { status, isInTime: performance.now() - began < 5000 };
  };
  // The start of the first program can take long, so the second connection may still have time for its own. The third one arrives with the second and has none left.
  const answers = await Promise.all((await next(3)).map(ask));
  const written = readFileSync(log, "utf8").split("\n").map(processIn).filter((id) => id !== null);
  if (written.length === 0) context.diagnostic("no program wrote its number before its end, so nothing was ended");
  const left = written.filter(isAlive);
  endAll(left);
  assert.deepEqual(left, []);
  assert.deepEqual(answers, Array.from({ length: 3 }, () => ({ status: "rejected", isInTime: true })));
});

for (const [name, options] of [["isn't there", { perl: "/nothing/perl" }], ["doesn't answer", { timeLimitMilliseconds: 200 }], ["says nothing", {}]] as const) {
  test(`a perl that ${name} closes only the socket, and the server is told once`, async (context) => {
    const folder = temporaryFolder(context);
    const told: string[] = [];
    const perl = perlThat(context, name === "doesn't answer" ? "exec /bin/sleep 30" : "exit 0");
    const settings: PeersOptions = { perl, ...options };
    const socket = await openCommandSocket({ folder, client, peers: createPeers(settings), callerOf: async () => assert.fail("nobody is known"), command: () => assert.fail("a command arrived"), log: (line) => void told.push(line), onClosed: () => void told.push("closed"), betweenChecksMilliseconds: 10 });
    await until(() => told.length > 0);
    assert.deepEqual(told, ["guild: closed, because the system didn't say who opened a connection", "closed"]);
    assert.equal(existsSync(socketPathOf(folder)), false);
    assert.equal((await start(folder, ["bots"]).result).code, 3);
    await socket.close();
  });
}

test("a client that doesn't read a long answer doesn't stop the server", async (context) => {
  const folder = temporaryFolder(context);
  const answered = Promise.withResolvers<void>();
  const command = async () => {
    answered.resolve();
    return { kind: "refused", reason: "x".repeat(4_000_000) } as const;
  };
  const socket = await openCommandSocket({ ...nobody, folder, client, command, log: () => undefined });
  context.after(socket.close);
  const script = `const body = '{"action":{"kind":"bots"}}'; const s = require("node:net").connect(process.argv[1]); s.write("POST /command HTTP/1.1\\r\\nHost: a\\r\\nContent-Length: " + body.length + "\\r\\n\\r\\n" + body); s.pause(); setTimeout(() => process.exit(), 2000);`;
  const silent = spawn(process.execPath, ["-e", script, socketPathOf(folder)], { stdio: "ignore" });
  await answered.promise;
  const began = performance.now();
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(performance.now() - began < 1000, "the server stopped with the write");
  silent.kill("SIGKILL");
});

test("a request that is arriving when its connection gets its turn arrives whole", async (context) => {
  const folder = temporaryFolder(context);
  const peers = createPeers({ perl: perlThat(context, '/bin/sleep 0.3; exec /usr/bin/perl "$@"'), most: 1 });
  const socket = await openCommandSocket({ ...nobody, folder, client, peers, command: async () => ({ kind: "refused", reason: "it arrived" }), log: () => undefined });
  context.after(socket.close);
  const body = JSON.stringify({ action: { kind: "bots" } });
  // The check of the server has the first turn. This one waits, with half of its body already read.
  const sent = connect(socketPathOf(folder));
  sent.write(`POST /command HTTP/1.1\r\nHost: a\r\nConnection: close\r\nContent-Length: ${body.length}\r\n\r\n${body.slice(0, 9)}`);
  await new Promise((resolve) => setTimeout(resolve, 900));
  sent.write(body.slice(9));
  assert.match(await text(sent), /it arrived/);
});

test("a socket that finds itself stays open, and one that another process answers for closes", async (context) => {
  const closed: string[] = [];
  const open = async (name: string, lineOf: () => Promise<readonly number[]>) => {
    const folder = temporaryFolder(context);
    const asked: number[] = [];
    const counted = async () => (asked.push(1), lineOf());
    const socket = await openCommandSocket({ ...nobody, folder, client, peers: { lineOf: counted }, command: () => assert.fail(), log: () => undefined, onClosed: () => void closed.push(name), betweenChecksMilliseconds: 10 });
    context.after(socket.close);
    return asked;
  };
  const right = await open("right", async () => [process.pid, 1]);
  const wrong = await open("wrong", async () => [process.ppid, 1]);
  await until(() => closed.length > 0);
  assert.deepEqual([right.length, wrong.length, closed], [1, 3, ["wrong"]]);
});

const sends = (folder: string, path: string, bodies: readonly (object | "wait")[]) => spawn(process.execPath, ["-e", sender, socketPathOf(folder), path, ...bodies.map((body) => (body === "wait" ? body : JSON.stringify(body)))], { stdio: ["pipe", "pipe", "inherit"] });

const programOf = ({ pid }: ChildProcess) => ({ isLive: true, processId: pid ?? 0 });

test("a program that sends the number of another bot is refused, and without a number it speaks only as its own bot", async (context) => {
  const team = await teamIn(context);
  writeIn(team.path, sessions);
  const bay = spawn("/bin/sleep", ["30"]);
  context.after(() => bay.kill());
  const action = { kind: "message", to: ["cod"], text: "Hello" };
  const ant = sends(team.folder, commandPath, [{ process: bay.pid, action }, { action }]);
  team.programs.set("t1", { created: 10, ...programOf(ant) }).set("t2", { created: 20, ...programOf(bay) });
  const [refused = "", saved = ""] = (await text(ant.stdout)).split("\n");
  assert.match(refused, /^400 .*older than the server.*Nothing was saved\. Run the same line again/);
  assert.match(saved, /^200 .*"saved"/);
  assert.deepEqual(rowsIn(team.path, "select author_bot, text from message"), [[1, "Hello"]]);
});

test("a connection keeps the bot that it had when it arrived", async (context) => {
  const team = await teamIn(context);
  writeIn(team.path, sessions);
  const action = { kind: "message", to: ["cod"], text: "Hello" };
  const caller = sends(team.folder, commandPath, [{ action }, "wait", { action }]);
  team.programs.set("t1", { created: 10, ...programOf(caller) });
  let output = "";
  caller.stdout.on("data", (data) => void (output += data));
  await until(() => output.includes("waits"));
  team.programs.set("t2", { created: 20, ...programOf(caller) }).delete("t1");
  caller.stdin.write("go\n");
  await once(caller, "close");
  assert.deepEqual(rowsIn(team.path, "select author_bot from message"), [[1], [1]]);
});

const session = (bot: number) => ({ id: bot, terminal: { address: { machine: null, terminal: `t${bot}` }, createdAtMilliseconds: 10 } });

test("a question of permission of a bot stays open when a program of another sends one", async (context) => {
  const folder = temporaryFolder(context);
  const programs = new Map<string, number>();
  const terminal = (bot: number) => ({ session: session(bot).terminal, isLive: true, processId: programs.get(`t${bot}`) ?? null, command: ["claude"], status: { state: "working", blockedKind: null, message: null, program: "claude-code", changedAtMilliseconds: 1 } }) as unknown as Terminal;
  const store = { bots: () => [1, 2], bot: (bot: number) => ({ agent: "claude", session: session(bot) }) as never };
  const terminals = { read: async (address: { readonly terminal: string }) => terminal(Number(address.terminal.slice(1))) };
  const asked: (number | undefined)[] = [];
  const permissions = createPermissions({ readers: new Map([["claude", createClaudePermissions(["claude"], "hook")]]), isOn: true, questions: { arrive: () => assert.fail("no question"), hungUp: () => undefined }, sessions: store, terminals, listed: () => [terminal(1), terminal(2)], newRequest: () => String(asked.length), now: Date.now, after: () => () => undefined, onChange: () => undefined, onError: (error) => assert.fail(String(error)) });
  // No question is in the terminals before the first request.
  permissions.terminalsChanged();
  const socket = await openCommandSocket({
    folder,
    client,
    peers: createPeers(),
    callerOf: createCallers({ sessions: store, terminals }),
    command: () => assert.fail("not a command"),
    permissions: { ask: (caller, ...rest) => (void caller.then((found) => asked.push(found?.bot)), permissions.ask(caller, ...rest)) },
    log: () => undefined,
  });
  context.after(socket.close);
  const input = JSON.stringify({ hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "touch a" }, cwd: "/w" });
  const bay = spawn("/bin/sh", ["-c", `"$0" permission; exit $?`, join(folder, "bin", "guild")], { stdio: ["pipe", "ignore", "inherit"] });
  programs.set("t2", bay.pid ?? 0);
  bay.stdin.end(input);
  context.after(() => bay.kill());
  await until(() => asked.length === 1);
  const ant = sends(folder, permissionPath, [{ process: bay.pid, input }, { input }]);
  programs.set("t1", ant.pid ?? 0);
  assert.match(await text(ant.stdout), /^400 .*\n200 /);
  assert.deepEqual([asked, bay.exitCode], [[2, 1], null]);
});

