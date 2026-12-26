import assert from "node:assert/strict";
import { once } from "node:events";
import { get, type IncomingMessage } from "node:http";
import { connect, type Socket } from "node:net";
import { setTimeout as wait } from "node:timers/promises";
import test, { type TestContext } from "node:test";
import { WebSocket } from "ws";
import { addressText } from "../server/configuration.ts";
import type { AttachOptions, Terminal } from "../server/core/ports/terminals.ts";
import { createLinks } from "../server/core/terminals/links.ts";
import { viewsOf } from "../server/core/terminals/views.ts";
import type { SocketRoute } from "../server/http/routes.ts";
import { startServer, type LogEntry } from "../server/http/server.ts";
import { createTerminalSockets } from "../server/http/terminals.ts";
import { createAccess } from "../server/security/access.ts";
import type { Connection, Entries } from "../server/security/entries.ts";
import { createToken } from "../server/security/token.ts";
import { until } from "./sessions.ts";

const origin = "http://127.0.0.1:4317";

async function serve(context: TestContext, sockets: readonly SocketRoute[] = []) {
  const token = createToken();
  const shown: string[] = [];
  const log: LogEntry[] = [];
  const answered: unknown[] = [];
  const created = createAccess({ allowedOrigins: [origin], token, onNewAddress: (next) => void shown.push(next) });
  const held = new Set<Connection>();
  const hold: Entries["hold"] = (entry, connection) => {
    const forget = created.entries.hold(entry, connection);
    held.add(connection);
    return () => {
      held.delete(connection);
      forget();
    };
  };
  const access = { ...created, entries: { ...created.entries, hold } };
  const action = Promise.withResolvers<void>();
  const server = await startServer({
    port: 0,
    access,
    page: new Map(),
    routes: [
      { method: "POST", pattern: "/api/act", answer: ({ body }) => ({ status: 200, body: { count: answered.push(body) } }) },
      { method: "POST", pattern: "/api/slow", answer: async ({ body }) => {
        answered.push(body);
        await action.promise;
        return { status: 200, body: "finished" };
      } },
    ],
    sockets,
    log: (entry) => void log.push(entry),
  });
  context.after(() => server.close());
  const ask = async (as: string) => {
    const [answer] = (await once(get({ port: server.port, path: "/api/session", headers: { Authorization: `Bearer ${as}`, Host: "127.0.0.1:4317" }, agent: false }), "response")) as [IncomingMessage];
    answer.resume();
    return answer.statusCode;
  };
  const send = async (as: string, path: string, begin: string) => {
    const socket: Socket = connect(server.port, "127.0.0.1");
    context.after(() => socket.destroy());
    let answer = "";
    socket.on("data", (data) => void (answer += data));
    socket.on("error", () => undefined);
    socket.write([`POST ${path} HTTP/1.1`, "Host: 127.0.0.1:4317", `Origin: ${origin}`, `Authorization: Bearer ${as}`, "Content-Type: application/json", "Content-Length: 5", "", begin].join("\r\n"));
    await once(socket, "connect");
    return { socket, answer: () => answer };
  };
  const open = async (as: string, path: string) => {
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}${path}`, ["agents-guild", `token.${as}`], { origin, headers: { Host: "127.0.0.1:4317" } });
    context.after(() => socket.terminate());
    socket.on("error", () => undefined);
    await once(socket, "open");
    return socket;
  };
  return { token, access, shown, log, answered, server, ask, send, open, held, finish: action.resolve };
}

const entered = ({ access }: Awaited<ReturnType<typeof serve>>, browser = 1) => access.entries.open({ kind: "browser", browser });

test("a request whose body ends after its entry was ended does nothing, and the one of another entry goes on", async (context) => {
  const world = await serve(context);
  const browser = entered(world);
  const late = await world.send(browser.token, "/api/act", '"on');
  const other = await world.send(world.token, "/api/act", '"tw');
  // Both requests are already waiting for their bodies.
  await wait(100);
  world.access.entries.end(browser.entry);
  late.socket.write('e"');
  other.socket.write('o"');
  await until(() => late.answer() !== "" && other.answer() !== "");
  assert.match(late.answer(), /^HTTP\/1\.1 401 /);
  assert.match(other.answer(), /^HTTP\/1\.1 200 /);
  assert.deepEqual(world.answered, ["two"]);
  assert.deepEqual(world.log.map(({ route, status }) => [route, status]).toSorted(), [["/api/act", 200], ["refused", 401]]);
});

test("what had already begun finishes, and the next request of that entry is refused", async (context) => {
  const world = await serve(context);
  const browser = entered(world);
  const { answer } = await world.send(browser.token, "/api/slow", '"fou"');
  await until(() => world.answered.length === 1);
  world.access.entries.end(browser.entry);
  world.finish();
  await until(() => answer().includes("finished"));
  assert.match(answer(), /^HTTP\/1\.1 200 /);
  assert.equal(await world.ask(browser.token), 401);
  assert.equal(await world.ask(world.token), 204);
});

function echoes() {
  const heard: string[] = [];
  const sockets = new Map<string, WebSocket>();
  const route: SocketRoute = { pattern: "/api/echo/:name", accept: (socket, { name }) => {
    sockets.set(String(name), socket);
    socket.on("message", (data) => {
      heard.push(`${name} ${data}`);
      socket.send(`heard ${data}`);
    });
  } };
  return { route, heard, sockets };
}

test("a client that ignores the close is neither heard nor answered after its entry ended, and the others go on", async (context) => {
  const { route, heard, sockets } = echoes();
  const world = await serve(context, [route]);
  const browser = entered(world);
  // This client never answers to a close, and goes on writing.
  const deaf = connect(world.server.port, "127.0.0.1");
  context.after(() => deaf.destroy());
  deaf.on("error", () => undefined);
  let received = "";
  deaf.on("data", (data) => void (received += data.toString("latin1")));
  deaf.write(["GET /api/echo/deaf HTTP/1.1", "Host: 127.0.0.1:4317", `Origin: ${origin}`, "Connection: Upgrade", "Upgrade: websocket", "Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==", `Sec-WebSocket-Protocol: agents-guild, token.${browser.token}`, "", ""].join("\r\n"));
  const says = (text: string) => deaf.write(Buffer.concat([Buffer.from([0x81, 0x80 | text.length, 0, 0, 0, 0]), Buffer.from(text)]));
  const other = await world.open(world.token, "/api/echo/other");
  await until(() => received.includes("101 "));
  says("before");
  await until(() => received.includes("heard before"));
  // With only this, the server goes on hearing the client.
  sockets.get("deaf")?.close();
  says("closing");
  await until(() => heard.includes("deaf closing"));
  const size = received.length;
  world.access.entries.end(browser.entry);
  const writing = setInterval(() => says("after"), 5);
  await until(() => deaf.closed || deaf.destroyed);
  clearInterval(writing);
  sockets.forEach((socket) => socket.send("more", () => undefined));
  other.send("still here");
  await until(() => heard.includes("other still here"));
  assert.deepEqual([heard, received.length], [["deaf before", "deaf closing", "other still here"], size]);
});

test("messages that had already arrived are dropped with their entry", async (context) => {
  const { route, heard } = echoes();
  const world = await serve(context, [{ ...route, accept: (socket, parameters) => {
    void route.accept(socket, parameters);
    socket.prependListener("message", (data) => void (String(data) === "1" && world.access.entries.end(browser.entry)));
  } }]);
  const browser = entered(world);
  const socket = await world.open(browser.token, "/api/echo/many");
  ["1", "2", "3"].forEach((text) => socket.send(text));
  await once(socket, "close");
  await wait(50);
  assert.deepEqual(heard, ["many 1"]);
});

test("the terminal of an ended entry is detached, and nothing more is typed in it", async (context) => {
  const terminal = { session: { address: { machine: "vm", terminal: "t1" }, createdAtMilliseconds: 5000 }, isLive: true } as unknown as Terminal;
  const written: string[][] = [];
  const closed: number[] = [];
  const outputs: AttachOptions["onOutput"][] = [];
  const attach = (_address: unknown, { onOutput }: AttachOptions) => {
    const index = written.push([]) - 1;
    outputs.push(onOutput);
    return { write: (text: string) => void written[index]?.push(text), resize: () => undefined, pause: () => undefined, resume: () => undefined, close: () => void closed.push(index), ended: new Promise<never>(() => undefined) };
  };
  const views = viewsOf({ read: async () => terminal, attach } as unknown as Parameters<typeof viewsOf>[0], () => undefined, { type: (_address: unknown, send: () => void) => send() } as unknown as Parameters<typeof viewsOf>[2]);
  const world = await serve(context, [createTerminalSockets(views, (error) => assert.fail(String(error))).route]);
  const browser = entered(world);
  const own = await world.open(browser.token, "/api/terminals/vm%2Ft1/5000");
  const other = await world.open(world.token, "/api/terminals/vm%2Ft1/5000");
  const answers = "\u001b[?1;2c";
  for (const [index, socket] of [own, other].entries()) {
    socket.send(JSON.stringify({ type: "resize", columns: 80, rows: 24 }));
    await until(() => written.length === index + 1);
    outputs[index]?.(Buffer.from("ready"));
    socket.send(JSON.stringify({ type: "input", data: answers, beat: 0 }));
    await until(() => written[index]?.length === 1);
  }
  world.access.entries.end(browser.entry);
  [own, other].forEach((socket) => socket.send(JSON.stringify({ type: "input", data: answers, beat: 0 }), () => undefined));
  await until(() => closed.length === 1 && written[1]?.length === 2);
  assert.deepEqual([written.map(({ length }) => length), closed], [[1, 2], [0]]);
});

test("a key that waits for the answer of its machine isn't typed after its entry ended", async (context) => {
  const terminal = { session: { address: { machine: "vm", terminal: "t1" }, createdAtMilliseconds: 5000 }, isLive: true } as unknown as Terminal;
  const written: string[] = [];
  const outputs: AttachOptions["onOutput"][] = [];
  const answers: ((isAnswered: boolean) => void)[] = [];
  const attach = (_address: unknown, { onOutput }: AttachOptions) => {
    outputs.push(onOutput);
    return { write: (text: string) => void written.push(text), resize: () => undefined, pause: () => undefined, resume: () => undefined, close: () => undefined, ended: new Promise<never>(() => undefined) };
  };
  let time = 0;
  const links = createLinks({ terminals: { answers: () => new Promise<boolean>((resolve) => void answers.push(resolve)) }, now: () => time, after: () => () => undefined, onError: (error) => assert.fail(String(error)) });
  const world = await serve(context, [createTerminalSockets(viewsOf({ read: async () => terminal, attach }, () => undefined, links), (error) => assert.fail(String(error))).route]);
  const type = async (as: string) => {
    const count = answers.length;
    const socket = await world.open(as, "/api/terminals/vm%2Ft1/5000");
    socket.send(JSON.stringify({ type: "resize", columns: 80, rows: 24 }));
    const index = outputs.length;
    await until(() => outputs.length > index);
    const beat = once(socket, "message");
    socket.send(JSON.stringify({ type: "ping" }));
    const { number } = JSON.parse(String((await beat)[0])) as { number: number };
    outputs[index]?.(Buffer.from("ready"));
    socket.send(JSON.stringify({ type: "input", data: "x", beat: number }));
    await until(() => answers.length > count);
  };
  await type(world.token);
  answers.shift()?.(true);
  await until(() => written.length === 1);
  // The last answer of the machine is old now, so the next key waits.
  time = 60_000;
  const browser = entered(world);
  await type(browser.token);
  assert.equal(written.length, 1);
  world.access.entries.end(browser.entry);
  answers.shift()?.(true);
  await wait(50);
  assert.deepEqual(written, ["x"]);
});

test("the server forgets a connection that closed", async (context) => {
  const { route } = echoes();
  const world = await serve(context, [route]);
  const socket = await world.open(world.token, "/api/echo/one");
  assert.equal(world.held.size, 1);
  socket.close();
  await until(() => world.held.size === 0);
});

test("after a new address the old token is refused at once, its pages close and a browser stays", async (context) => {
  const { route } = echoes();
  const world = await serve(context, [route]);
  const browser = entered(world);
  const page = await world.open(world.token, "/api/echo/page");
  const kept = await world.open(browser.token, "/api/echo/kept");
  const closing = once(page, "close");
  const next = world.access.renewAddress();
  assert.deepEqual(world.shown, [next]);
  assert.deepEqual(await Promise.all([world.token, next, browser.token].map(world.ask)), [401, 204, 204]);
  assert.equal((await closing)[0], 1006);
  const answer = once(kept, "message");
  kept.send("here");
  assert.equal(String((await answer)[0]), "heard here");
  assert.doesNotMatch(JSON.stringify(world.log), new RegExp([world.token, next, browser.token].join("|")));
});

test("the terminal shows an address in one form", () => {
  const read = { configuration: { allowedOrigins: [origin, "https://guild.example.com"] }, files: ["/a.json", "/b.json"] } as unknown as Parameters<typeof addressText>[0];
  assert.equal(addressText(read, "abc"), `Open ${origin}/#token=abc\nConfiguration: /a.json and /b.json`);
});
