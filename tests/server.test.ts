import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import { connect, type Socket } from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import test, { after, before, beforeEach } from "node:test";
import { WebSocket } from "ws";
import { longestBody } from "../server/http/body.ts";
import { readPage } from "../server/http/page.ts";
import { parametersOf } from "../server/http/routes.ts";
import { startServer, type LogEntry, type RunningServer } from "../server/http/server.ts";
import { createToken } from "../server/security/token.ts";

const token = createToken();
const origin = "http://127.0.0.1:4317";
const authorization = `Authorization: Bearer ${token}`;
const entries: LogEntry[] = [];
const accepted: WebSocket[] = [];
let folder: string;
let server: RunningServer;

before(async () => {
  folder = await mkdtemp(join(tmpdir(), "agents-guild-"));
  await mkdir(join(folder, "page", "assets"), { recursive: true });
  await writeFile(join(folder, "secret.txt"), "outside");
  await writeFile(join(folder, "page", "index.html"), '<meta content="{style-nonce}">');
  await writeFile(join(folder, "page", "assets", "main.js"), "run();");
  await writeFile(join(folder, "page", "assets", "hat.webp"), "a drawing");
  await writeFile(join(folder, "page", "tab.png"), "an icon");
  await writeFile(join(folder, "page", "app.webmanifest"), "{}");
  await writeFile(join(folder, "page", "large.js"), "a".repeat(8 * 1024 * 1024));
  await symlink(join(folder, "secret.txt"), join(folder, "page", "link.txt"));
  await mkdir(join(folder, "outside"));
  await writeFile(join(folder, "outside", "secret.txt"), "outside");
  await symlink(join(folder, "outside"), join(folder, "page", "linked"));
  server = await startServer({
    port: 0,
    access: { allowedOrigins: [origin], token },
    page: await readPage(join(folder, "page")),
    routes: [
      { method: "POST", pattern: "/api/agents/:address/echo", answer: ({ parameters, query, body }) => ({ status: 202, body: { parameters, after: query.get("after"), body } }) },
      { method: "GET", pattern: "/api/broken", answer: () => Promise.reject(new Error(`secret ${token}`)) },
      { method: "GET", pattern: "/api/unwritable", answer: () => ({ status: 200, body: 1n }) },
    ],
    sockets: [
      {
        pattern: "/api/echo/:address",
        accept: (socket, { address }) => {
          accepted.push(socket);
          if (address === "broken") throw new Error("private");
          if (address === "rejected") return Promise.reject(new Error("private"));
          socket.send(`hello ${address}`);
          return undefined;
        },
      },
    ],
    log: (entry) => void entries.push(entry),
  });
});
after(async () => {
  await server.close();
  await rm(folder, { recursive: true });
});
beforeEach(() => {
  entries.length = 0;
  accepted.length = 0;
});

const closing = (socket: Socket) => new Promise<void>((resolve) => void socket.once("close", () => resolve()));

async function exchange(lines: readonly string[], body = ""): Promise<string> {
  const socket = connect(server.port, server.address);
  const chunks: Buffer[] = [];
  socket.on("data", (chunk) => void chunks.push(chunk));
  socket.on("error", () => undefined);
  socket.setTimeout(2000, () => socket.destroy());
  socket.write([...lines, "", body].join("\r\n"));
  await closing(socket);
  return Buffer.concat(chunks).toString();
}

const policyOf = (response: string) => /Content-Security-Policy: ([^\r]*)/.exec(response)?.[1];
const statusOf = (response: string) => Number(response.split(" ")[1]);
const bodyOf = (response: string) => response.split("\r\n\r\n").slice(1).join("\r\n\r\n");
const request = (target: string, ...headers: readonly string[]) => exchange([`GET ${target} HTTP/1.1`, "Host: 127.0.0.1:4317", "Connection: close", ...headers]);
const post = (target: string, body: string, ...headers: readonly string[]) =>
  exchange([`POST ${target} HTTP/1.1`, "Host: 127.0.0.1:4317", "Connection: close", `Content-Length: ${Buffer.byteLength(body)}`, ...headers], body);
const upgradeHeaders = ["Connection: Upgrade", "Upgrade: websocket", "Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=="];
const upgrade = (target: string, ...headers: readonly string[]) => exchange([`GET ${target} HTTP/1.1`, ...upgradeHeaders, ...headers]);
const protocols = `Sec-WebSocket-Protocol: agents-guild, token.${token}`;
const openSocket = (target = "/api/echo/t4") => new WebSocket(`ws://${server.address}:${server.port}${target}`, ["agents-guild", `token.${token}`], { origin, headers: { Host: "127.0.0.1:4317" } });
const isAlive = async () => assert.equal(statusOf(await request("/api/session", authorization)), 204);

test("the server listens only on 127.0.0.1", async () => {
  assert.equal(server.address, "127.0.0.1");
  const others = Object.values(networkInterfaces()).flatMap((addresses) => addresses ?? []).filter(({ address, family }) => family === "IPv4" && address !== "127.0.0.1").map(({ address }) => address);
  for (const address of ["::1", ...others]) {
    const socket = connect({ port: server.port, host: address, timeout: 2000 });
    const result = await Promise.race([once(socket, "connect").then(() => "connected", () => "refused"), once(socket, "timeout").then(() => "refused", () => "refused")]);
    socket.destroy();
    assert.equal(result, "refused", address);
  }
});

test("the page needs no token, only the right Host", async () => {
  const response = await request("/");
  assert.equal(statusOf(response), 200);
  const nonce = /<meta content="([A-Za-z0-9+/]{22}==)">/.exec(bodyOf(response))?.[1];
  assert.ok(nonce);
  assert.equal(policyOf(response), `default-src 'none'; script-src 'self'; style-src 'self' 'nonce-${nonce}'; style-src-attr 'unsafe-inline'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`);
  assert.notEqual(bodyOf(await request("/")), bodyOf(response));
  assert.match(response, /Content-Type: text\/html; charset=utf-8/);
  assert.match(await request("/assets/main.js?v=1"), /Content-Type: text\/javascript[\s\S]*run\(\);$/);
  assert.equal(statusOf(await exchange(["GET / HTTP/1.1", "Host: evil.example.com", "Connection: close"])), 403);
  assert.equal(statusOf(await exchange(["GET / HTTP/1.1", "Host: 127.0.0.1:4317", "Host: 127.0.0.1:4317", "Connection: close"])), 403);
  assert.equal(bodyOf(await exchange(["HEAD / HTTP/1.1", "Host: 127.0.0.1:4317", "Connection: close"])), "");
});

test("a drawing of the page is served as an image", async () => {
  assert.match(await request("/assets/hat.webp"), /content-type: image\/webp/i);
});

test("the icons and the manifest are served with their types, without the token", async () => {
  assert.match(await request("/tab.png"), /content-type: image\/png\r/i);
  assert.match(await request("/app.webmanifest"), /content-type: application\/manifest\+json\r/i);
});

test("only the files of the page are served", async () => {
  for (const target of ["/../secret.txt", "/%2e%2e/secret.txt", "/link.txt", "/linked/secret.txt", "/assets", "/api", "/%61pi/session", "http://evil.example.com/", "//evil.example.com/"]) {
    const response = await request(target);
    assert.equal(statusOf(response), 404, target);
    assert.doesNotMatch(response, /outside/);
  }
  assert.equal(statusOf(await post("/", "", `Origin: ${origin}`)), 405);
});

test("every answer has the headers of security and none of CORS", async () => {
  const upgraded = await upgrade("/api/echo/t4", "Host: 127.0.0.1:4317");
  for (const response of [await request("/"), await request("/api/session"), await request("/nothing"), upgraded]) {
    assert.equal(policyOf(response)?.replace(/ .nonce-[^']+'/, ""), "default-src 'none'; script-src 'self'; style-src 'self'; style-src-attr 'unsafe-inline'; img-src 'self' blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    assert.match(response, /Cache-Control: no-store/);
    assert.match(response, /Referrer-Policy: no-referrer/);
    assert.match(response, /X-Content-Type-Options: nosniff/);
    assert.doesNotMatch(response, /Access-Control/i);
  }
});

test("the API is refused without the right Host, Origin and token", async () => {
  assert.equal(statusOf(await request("/api/session", authorization)), 204);
  assert.equal(statusOf(await request("/api/session", authorization, `Origin: ${origin}`)), 204);
  assert.equal(statusOf(await request("/api/session")), 401);
  assert.equal(statusOf(await request("/api/session", "Authorization: Bearer wrong")), 401);
  assert.equal(statusOf(await request(`/api/session?token=${token}`)), 401);
  assert.equal(statusOf(await request("/api/nothing")), 401);
  assert.equal(statusOf(await request("/api/nothing", authorization)), 404);
  assert.equal(statusOf(await request("/api/session", authorization, "Origin: https://evil.example.com")), 403);
  assert.equal(statusOf(await exchange(["GET /api/session HTTP/1.1", "Host: evil.example.com", "Connection: close", authorization])), 403);
  assert.equal(statusOf(await post("/api/session", "", authorization, `Origin: ${origin}`)), 405);
});

test("a POST needs one Origin, a type and a body that isn't too large", async () => {
  const target = "/api/agents/coder.example%2Ft4/echo?after=3";
  const valid = [authorization, `Origin: ${origin}`, "Content-Type: application/json"];
  const response = await post(target, `{"text":"it's $(x)\\n"}`, ...valid);
  assert.equal(statusOf(response), 202);
  assert.deepEqual(JSON.parse(bodyOf(response)), { parameters: { address: "coder.example/t4" }, after: "3", body: { text: "it's $(x)\n" } });
  assert.equal(statusOf(await post(target, "{}", authorization, "Content-Type: application/json")), 403);
  assert.equal(statusOf(await post(target, "{}", ...valid, `Origin: ${origin}`)), 403);
  assert.equal(statusOf(await post(target, "{}", authorization, `Origin: ${origin}`, "Content-Type: text/plain")), 415);
  assert.equal(statusOf(await post(target, "{", ...valid)), 400);
  assert.equal(statusOf(await post(target, `"${"a".repeat(longestBody - 2)}"`, ...valid)), 202);
  assert.equal(statusOf(await post(target, `"${"a".repeat(longestBody - 1)}"`, ...valid)), 413);
});

test("a body that is too large is refused before its end, and the connection closes", async () => {
  const headers = ["POST /api/agents/t4/echo HTTP/1.1", "Host: 127.0.0.1:4317", authorization, `Origin: ${origin}`, "Content-Type: application/json", `Content-Length: ${longestBody * 8}`];
  const response = await exchange(headers, "a".repeat(longestBody + 1));
  assert.equal(statusOf(response), 413);
  assert.match(response, /Connection: close/);
});

test("only GET and HEAD may come without an Origin", async () => {
  for (const method of ["POST", "PUT", "DELETE", "OPTIONS"]) assert.equal(statusOf(await exchange([`${method} /api/session HTTP/1.1`, "Host: 127.0.0.1:4317", "Connection: close", authorization])), 403, method);
});

test("a route that fails says nothing about the error, and the server goes on", async () => {
  const response = await request("/api/broken", authorization);
  assert.equal(statusOf(response), 500);
  assert.doesNotMatch(response, /secret/);
  assert.equal(await request("/api/unwritable", authorization), "");
  await isAlive();
});

test("a WebSocket with the right Host, Origin and token is accepted, and the token doesn't come back", async () => {
  const socket = openSocket("/api/echo/coder.example%2Ft4");
  const [[response], [message]] = await Promise.all([once(socket, "upgrade"), once(socket, "message")]);
  assert.equal(String(message), "hello coder.example/t4");
  assert.equal(socket.protocol, "agents-guild");
  assert.ok(!JSON.stringify(response.rawHeaders).includes(token));
  socket.close();
  await once(socket, "close");
});

test("a WebSocket is refused before it exists", async () => {
  const host = "Host: 127.0.0.1:4317";
  const from = `Origin: ${origin}`;
  const cases: readonly (readonly [number, string, ...string[]])[] = [
    [403, "/api/echo/t4", from, protocols],
    [403, "/api/echo/t4", "Host: evil.example.com", from, protocols],
    [403, "/api/echo/t4", host, host, from, protocols],
    [403, "/api/echo/t4", host, protocols],
    [403, "/api/echo/t4", host, "Origin: null", protocols],
    [403, "/api/echo/t4", host, "Origin: https://evil.example.com", protocols],
    [403, "/api/echo/t4", host, from, from, protocols],
    [401, "/api/echo/t4", host, from],
    [401, "/api/echo/t4", host, from, "Sec-WebSocket-Protocol: agents-guild, token.wrong"],
    [401, "/api/echo/t4", host, from, `${protocols}, token.wrong`],
    [401, `/api/echo/t4?token=${token}`, host, from, "Sec-WebSocket-Protocol: agents-guild"],
    [401, "/api/echo/t4", host, from, authorization],
    [401, "/api/nothing", host, from],
    [404, "/api/nothing", host, from, protocols],
  ];
  for (const [status, target, ...headers] of cases) assert.equal(statusOf(await upgrade(target, ...headers)), status, `${target} ${headers.join(", ")}`);
  assert.equal(accepted.length, 0);
});

test("the token doesn't come back when it is the first protocol", async () => {
  const socket = new WebSocket(`ws://${server.address}:${server.port}/api/echo/t4`, [`token.${token}`, "agents-guild"], { origin, headers: { Host: "127.0.0.1:4317" } });
  await once(socket, "message");
  assert.equal(socket.protocol, "agents-guild");
  socket.terminate();
});

test("a refused client that keeps its side open loses the connection", async () => {
  const socket = connect({ port: server.port, host: server.address, allowHalfOpen: true });
  socket.on("error", () => undefined);
  socket.write(["GET /api/echo/t4 HTTP/1.1", ...upgradeHeaders, "Host: 127.0.0.1:4317", "", ""].join("\r\n"));
  socket.resume();
  await once(socket, "end");
  const lost = closing(socket).then(() => "lost");
  const writing = setInterval(() => socket.write("x"), 20);
  const result = await Promise.race([lost, setTimeout(2000, "still open", { ref: false })]);
  clearInterval(writing);
  socket.destroy();
  assert.equal(result, "lost");
});

test("a WebSocket whose route fails is closed, and the server goes on", async () => {
  for (const address of ["broken", "rejected"]) {
    const [code] = await once(openSocket(`/api/echo/${address}`), "close");
    assert.equal(code, 1011);
  }
  assert.deepEqual(entries.map(({ status }) => status), [101, 500, 101, 500]);
  await isAlive();
});

test("a client that leaves in the middle of a refusal doesn't stop the server", async () => {
  const lines = ["GET /api/echo/t4 HTTP/1.1", ...upgradeHeaders, "Host: 127.0.0.1:4317", "", ""].join("\r\n");
  await Promise.all(
    Array.from({ length: 50 }, async () => {
      const socket = connect(server.port, server.address);
      socket.on("error", () => undefined);
      await once(socket, "connect");
      const closed = closing(socket);
      socket.write(lines, () => socket.resetAndDestroy());
      await closed;
    }),
  );
  await isAlive();
});

test("a message that is too large closes only its WebSocket", async () => {
  const socket = openSocket();
  await once(socket, "message");
  socket.send("a".repeat(64 * 1024 + 1));
  const [code] = await once(socket, "close");
  assert.equal(code, 1009);
  await isAlive();
});

test("the log has the method, the pattern and the status, and never the token or the address", async () => {
  await request("/api/session", authorization);
  await request("/api/session", "Authorization: Bearer wrong-token");
  await request(`/api/session?token=${token}`, authorization);
  await request(`/${token}`);
  await request("/api/broken", authorization);
  await post(`/api/agents/private-name/echo?token=${token}`, `"private text"`, authorization, `Origin: ${origin}`, "Content-Type: application/json");
  await upgrade(`/api/echo/private-name?token=${token}`, "Host: 127.0.0.1:4317", `Origin: ${origin}`, "Sec-WebSocket-Protocol: agents-guild, token.wrong-token");
  const socket = openSocket("/api/echo/private-name");
  await once(socket, "message");
  socket.terminate();
  assert.deepEqual(entries.map(({ method, route, status }) => `${method} ${route} ${status}`), [
    "GET /api/session 204",
    "GET refused 401",
    "GET /api/session 204",
    "GET unknown 404",
    "GET failed 500",
    "POST /api/agents/:address/echo 202",
    "GET refused 401",
    "GET /api/echo/:address 101",
  ]);
  const log = JSON.stringify(entries);
  [token, "wrong-token", "private"].forEach((secret) => assert.ok(!log.includes(secret)));
});

test("the end of the server closes its WebSockets", async () => {
  const other = await startServer({ port: 0, access: { allowedOrigins: [origin], token }, page: new Map(), routes: [], sockets: [{ pattern: "/api/echo", accept: (socket) => socket.send("hello") }], log: () => undefined });
  const socket = new WebSocket(`ws://${other.address}:${other.port}/api/echo`, ["agents-guild", `token.${token}`], { origin, headers: { Host: "127.0.0.1:4317" } });
  await once(socket, "message");
  await Promise.all([once(socket, "close"), other.close()]);
});

test("the server ends with clients that don't read or don't finish", async () => {
  const other = await startServer({ port: 0, access: { allowedOrigins: [origin], token }, page: await readPage(join(folder, "page")), routes: [], sockets: [], log: () => undefined });
  const open = async (text: string) => {
    const socket = connect(other.port, other.address);
    socket.on("error", () => undefined);
    await once(socket, "connect");
    socket.pause();
    socket.write(text);
    return socket;
  };
  const start = "GET /large.js HTTP/1.1\r\nHost: 127.0.0.1:4317\r\n";
  const slow = await open(`${start}\r\n`);
  const unfinished = await open(start);
  await setTimeout(200);
  slow.write(["GET /api/echo HTTP/1.1", ...upgradeHeaders, "Host: 127.0.0.1:4317", "", ""].join("\r\n"));
  await setTimeout(200);
  const result = await Promise.race([other.close().then(() => "closed"), setTimeout(3000, "still open", { ref: false })]);
  [slow, unfinished].forEach((socket) => socket.destroy());
  assert.equal(result, "closed");
});

test("a port in use is an error", async () => {
  await assert.rejects(startServer({ port: server.port, access: { allowedOrigins: [origin], token }, page: new Map(), routes: [], sockets: [], log: () => undefined }), { code: "EADDRINUSE" });
});

test("the parts of an address are decoded one by one", () => {
  assert.deepEqual(parametersOf("/api/agents/:address/messages", "/api/agents/coder.example%2Ft4/messages"), { address: "coder.example/t4" });
  ["/api/agents//messages", "/api/agents/%E0%A4%A/messages", "/api/agents/t4", "/api/agents/a/b/messages", "/api/agents/t4/messages/more"].forEach((path) => assert.equal(parametersOf("/api/agents/:address/messages", path), null, path));
});
