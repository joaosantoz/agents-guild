import assert from "node:assert/strict";
import { execFileSync, fork, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, cpSync, existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import test, { type TestContext } from "node:test";
import { WebSocket } from "ws";
import { isAlive } from "./processes.ts";
import { configure, endChild, endLeftovers, onFreePort, outputWith, root } from "./running.ts";
import { fakeSession, type Session, until } from "./sessions.ts";

function copyOf(session: Session): string {
  const app = `${session.folder}/app`;
  ["server", "contract", "development", "web", "package.json", "package-lock.json", "tsconfig.json"].forEach((name) => cpSync(`${root}${name}`, `${app}/${name}`, { recursive: true }));
  writeFileSync(`${app}/vite.config.ts`, readFileSync(`${root}vite.config.ts`, "utf8").replace('root: "web",', 'root: "web",\n  cacheDir: "../cache",'));
  symlinkSync(`${root}node_modules`, `${app}/node_modules`);
  return app;
}

const childrenOf = (pid: number | undefined) => execFileSync("ps", ["-A", "-o", "pid=,ppid=,args="], { encoding: "utf8" }).split("\n").map((line) => line.trim().split(/\s+/)).filter(([, parent]) => parent === String(pid)).map(([id, , ...command]) => ({ pid: Number(id), command: command.join(" ") }));

async function develop(context: TestContext, more: (folder: string) => object = () => ({})) {
  const session = fakeSession(context);
  const app = copyOf(session);
  return onFreePort((port) => developOn(context, session, app, port, more(session.folder)));
}

async function developOn(context: TestContext, session: Session, app: string, port: number, more: object) {
  const wrapper = `${session.folder}/hc-seen`;
  writeFileSync(wrapper, `#!/bin/bash\nenv > "${session.folder}/environment.$$"\nfor fd in 3 4 5 6 7 8 9; do [ -S /dev/fd/$fd ] && echo "socket $fd" >> "${session.folder}/sockets"; done\nexec "${session.options.command}" "$@"\n`);
  chmodSync(wrapper, 0o755);
  const origin = `http://127.0.0.1:${port}`;
  const path = configure(session, { port, allowedOrigins: [origin], hc: wrapper, ...more });
  const parent = spawn(process.execPath, [`${app}/development/main.ts`, path], { env: session.options.environment, stdio: ["ignore", "pipe", "pipe"] });
  const exited = once(parent, "exit");
  let output = "";
  let log = "";
  parent.stdout.on("data", (data) => void (output += data));
  parent.stderr.on("data", (data) => void (log += data));
  const servers = new Set<number>();
  const server = () => {
    const pid = childrenOf(parent.pid).find(({ command }) => command.includes("development/server.ts"))?.pid;
    if (pid !== undefined) servers.add(pid);
    return pid;
  };
  const end = async () => {
    server();
    await endChild(parent);
    await endLeftovers(servers);
  };
  session.servers.push(end);
  context.after(end);
  await outputWith(parent, "Open ");
  const token = /#token=(\S+)/.exec(output)?.[1] ?? assert.fail(output);
  const status = (address: string, headers: Record<string, string> = {}, method = "GET") =>
    new Promise<number>((resolve, reject) => {
      const asked = request({ host: "127.0.0.1", port, path: address, method, headers, agent: false }, (answer) => {
        answer.resume();
        resolve(answer.statusCode ?? 0);
      });
      asked.on("error", reject).end();
    });
  const bearer = { Authorization: `Bearer ${token}` };
  const isUp = async () => (await status("/api/session", bearer)) === 204;
  const edit = (name: string, change: (text: string) => string) => writeFileSync(`${app}/${name}`, change(readFileSync(`${app}/${name}`, "utf8")));
  const untilUp = async () => {
    for (let tries = 0; !(await isUp()); tries += 1) {
      assert.ok(tries < 150, log);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  };
  await untilUp();
  server();
  return { session, app, port, origin, token, path, parent, exited, server, status, bearer, edit, isUp, untilUp, output: () => output, log: () => log };
}

const opened = (socket: WebSocket) => new Promise<number>((resolve) => socket.on("open", () => resolve(101)).on("unexpected-response", (_request, { statusCode }) => resolve(statusCode ?? 0)).on("error", () => undefined));

test("only the page and its code are served without the token, and only to the right Host and Origin", async (context) => {
  const { app, origin, port, token, path, status, bearer, session, log } = await develop(context);
  const page = await fetch(origin);
  const policy = page.headers.get("content-security-policy") ?? "";
  const nonce = /'nonce-([^']+)'/.exec(policy)?.[1] ?? assert.fail(policy);
  assert.match(policy, /script-src 'self'; style-src 'self' 'nonce-[^']+'; style-src-attr/);
  const html = await page.text();
  assert.ok(html.includes("/@vite/client") && html.includes(nonce) && !html.includes("{style-nonce}") && !html.includes(token));
  assert.ok(!(await (await fetch(origin)).text()).includes(nonce));

  for (const address of ["/main.ts", "/@vite/client", "/App.vue", `/@fs${app}/contract/state.ts`]) {
    assert.equal(await status(address), 200, address);
    assert.equal(await status(address, { Host: "example.com" }), 403, address);
    assert.equal(await status(address, { Origin: "https://example.com" }), 403, address);
  }
  const editor = "/__open-in-editor?file=main.ts";
  for (const address of [`http://127.0.0.1:${port}${editor}`, `http://x${editor}`, `/${editor}`, `http://x/main.ts`, "*"]) assert.equal(await status(address), 404, address);
  const hidden = [`${app}/server/main.ts`, `${app}/package.json`, path].flatMap((file) => ["", "?raw", "?import&raw", "?url", "?inline"].map((end) => `/@fs${file}${end}`));
  for (const address of [...hidden, editor, "/nothing"]) assert.ok([403, 404].includes(await status(address)), address);
  assert.equal(await status("/", { Origin: origin }, "POST"), 405);

  assert.equal(await status("/api/session"), 401);
  assert.equal(await status("/api/session", { ...bearer, Host: "example.com" }), 403);
  assert.equal(await status("/api/tasks", { ...bearer, Origin: "https://example.com" }, "POST"), 403);
  assert.equal(await status("/api/tasks", bearer, "POST"), 403);

  const socketAt = (address: string, protocols: string[], from: string) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${address}`, protocols, { origin: from });
    context.after(() => socket.terminate());
    return opened(socket);
  };
  const client = await (await fetch(`${origin}/@vite/client`)).text();
  const viteToken = /wsToken = "([^"]+)"/.exec(client)?.[1] ?? assert.fail("no token of Vite");
  assert.equal(await socketAt("/api/state", ["agents-guild", `token.${token}`], origin), 101);
  assert.equal(await socketAt("/api/state", ["agents-guild", "token.other"], origin), 401);
  assert.equal(await socketAt("/api/state", ["agents-guild", `token.${token}`], "https://example.com"), 403);
  assert.equal(await socketAt(`/?token=${viteToken}`, ["vite-hmr"], origin), 101);
  assert.equal(await socketAt(`/?token=${viteToken}`, ["vite-hmr"], "https://example.com"), 403);

  for (const event of ["vite:invalidate", "vite:invoke"]) {
    const socket = new WebSocket(`ws://127.0.0.1:${port}/?token=${viteToken}`, ["vite-hmr"], { origin });
    context.after(() => socket.terminate());
    await opened(socket);
    socket.send(JSON.stringify({ type: "custom", event }));
    await until(() => log().split("The page failed").length > (event === "vite:invoke" ? 2 : 1), log);
    assert.equal(await status("/"), 200, event);
  }

  const environments = () => readdirSync(session.folder).filter((name) => name.startsWith("environment.")).map((name) => readFileSync(`${session.folder}/${name}`, "utf8")).join("");
  await until(() => environments().includes("FAKE_HC_FOLDER="));
  const seen = environments();
  assert.ok(!seen.includes(token) && !seen.includes("NODE_CHANNEL") && !seen.includes("NODE_ENV"));
  assert.equal(existsSync(`${session.folder}/sockets`), false);
});

test("the page changes without a reload, the server starts again with the same address, and Ctrl+C ends everything", async (context) => {
  const { origin, port, token, parent, exited, server, status, bearer, edit, untilUp, output, log } = await develop(context);
  await (await fetch(`${origin}/App.vue`)).text();
  const client = await (await fetch(`${origin}/@vite/client`)).text();
  const updates: string[] = [];
  const live = new WebSocket(`ws://127.0.0.1:${port}/?token=${/wsToken = "([^"]+)"/.exec(client)?.[1]}`, ["vite-hmr"], { origin });
  context.after(() => live.terminate());
  live.on("message", (data) => void updates.push(String(data)));
  await opened(live);
  const first = server() ?? assert.fail("no server");
  edit("web/App.vue", (text) => text.replace("<template>", "<template><!-- changed -->"));
  await until(() => updates.some((update) => update.includes('"type":"update"') && update.includes("/App.vue")), () => updates.join("\n"));
  assert.equal(server(), first);

  const state = new WebSocket(`ws://127.0.0.1:${port}/api/state`, ["agents-guild", `token.${token}`], { origin });
  await opened(state);
  edit("server/configuration.ts", (text) => `${text}\n`);
  edit("contract/state.ts", (text) => `${text}\n`);
  await once(state, "close");
  await until(() => ![undefined, first].includes(server()));
  await untilUp();
  assert.equal(isAlive(first), false);

  const good = "export const lineOfTheTest = 1;\n";
  edit("server/main.ts", (text) => `${text}const = broken;\n`);
  await until(() => log().includes("SyntaxError") && log().includes("The server stopped."));
  assert.equal(await status("/api/session", bearer), 502);
  assert.equal(await status("/"), 200);
  edit("server/main.ts", (text) => text.replace("const = broken;\n", good));
  await untilUp();
  assert.equal(output().split("#token=").length, 2);
  assert.ok(!log().includes(token));

  const last = server() ?? assert.fail("no server");
  await until(() => childrenOf(last).length > 0);
  const events = childrenOf(last).map(({ pid }) => pid);
  parent.kill("SIGINT");
  assert.deepEqual(await exited, [0, null]);
  assert.equal(isAlive(last), false);
  await until(() => !events.some(isAlive));
});

test("the address changes with a Remove, and the server started again accepts only the new one", async (context) => {
  const { session, origin, token, edit, server, output, status, log } = await develop(context, (folder) => ({ team: { folder: `${folder}/team`, user: "zoe" } }));
  const first = server();
  const removed = await fetch(`${origin}/api/browsers/remove-all`, { method: "POST", headers: { Authorization: `Bearer ${token}`, Origin: origin, "Content-Type": "application/json" }, body: "{}" });
  const { token: next } = (await removed.json()) as { readonly token: string };
  await until(() => output().endsWith(`Open ${origin}/#token=${next}\nConfiguration: ${session.folder}/config.json\n`), output);
  const statusOf = (as: string) => status("/api/session", { Authorization: `Bearer ${as}` });
  edit("server/configuration.ts", (text) => `${text}\n`);
  await until(() => ![undefined, first].includes(server()));
  for (let tries = 0; (await statusOf(next)) !== 204; tries += 1) {
    assert.ok(tries < 150, log());
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  assert.equal(await statusOf(token), 401);
});

async function runDev(context: TestContext, session: Session, app: string, port: number) {
  const origin = `http://127.0.0.1:${port}`;
  const path = configure(session, { port, allowedOrigins: [origin] });
  const npm = spawn("npm", ["run", "dev", "--", path], { cwd: app, env: { ...session.options.environment, HOME: session.folder }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  const exited = once(npm, "exit");
  const group = () => execFileSync("ps", ["-A", "-o", "pid=,pgid=,args="], { encoding: "utf8" }).split("\n").map((line) => line.trim().split(/\s+/)).filter(([, id]) => id === String(npm.pid)).map(([pid, , ...command]) => ({ pid: Number(pid), command: command.join(" ") }));
  const end = async () => {
    group().forEach(({ pid }) => process.kill(pid, "SIGKILL"));
    await exited;
  };
  session.servers.push(end);
  context.after(end);
  return { npm, origin, group, output: await outputWith(npm, "#token=") };
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  test(`${signal} sent to npm, the command and the server together lets the server finish its stop`, async (context) => {
    const session = fakeSession(context);
    const app = copyOf(session);
    const mark = `${session.folder}/stopped`;
    const text = readFileSync(`${app}/server/main.ts`, "utf8");
    const slow = text.replace("    process.exit(0);\n", `    await new Promise((resolve) => setTimeout(resolve, 700));\n    (await import("node:fs")).writeFileSync(${JSON.stringify(mark)}, "yes");\n    process.exit(0);\n`);
    assert.notEqual(slow, text);
    writeFileSync(`${app}/server/main.ts`, slow);
    const { npm, origin, output, group } = await onFreePort((port) => runDev(context, session, app, port));
    const token = /#token=(\S+)/.exec(output)?.[1] ?? "";
    for (let tries = 0; (await fetch(`${origin}/api/session`, { headers: { Authorization: `Bearer ${token}` } })).status !== 204; tries += 1) {
      assert.ok(tries < 100);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    const command = group().find(({ command: line }) => line.includes("development/main.ts") && !line.startsWith("sh"))?.pid ?? assert.fail("no command");
    process.kill(-(npm.pid ?? assert.fail()), signal);
    await until(() => !isAlive(command));
    assert.ok(existsSync(mark));
    await until(() => group().length === 0);
  });
}

test("the server ends when the command is killed", async (context) => {
  const { parent, server } = await develop(context);
  const pid = server() ?? assert.fail("no server");
  parent.kill("SIGKILL");
  await until(() => !isAlive(pid));
});

test("a port in use stops the command, and no server starts", async (context) => {
  const session = fakeSession(context);
  const other = createServer().listen(0, "127.0.0.1");
  context.after(() => other.close());
  await once(other, "listening");
  const { port } = other.address() as AddressInfo;
  const path = configure(session, { port, allowedOrigins: [`http://127.0.0.1:${port}`] });
  const child = spawn(process.execPath, [`${root}development/main.ts`, path], { env: session.options.environment, stdio: ["ignore", "ignore", "pipe"] });
  const end = () => endChild(child);
  session.servers.push(end);
  context.after(end);
  let log = "";
  child.stderr.on("data", (data) => void (log += data));
  assert.deepEqual(await once(child, "close"), [1, null]);
  assert.equal(log, `port: ${port} is in use by another program.\n`);
  assert.equal(existsSync(`${session.folder}/arguments`), false);
});

async function startWithToken(context: TestContext, session: Session, given: string, port: number) {
  const origin = `http://127.0.0.1:${port}`;
  const path = configure(session, { port, allowedOrigins: [origin] });
  const child = fork(`${root}server/main.ts`, [path, given, `--token=${given}`], { env: { ...session.options.environment, TOKEN: given, AGENTS_GUILD_TOKEN: given }, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  const end = () => endChild(child);
  session.servers.push(end);
  context.after(end);
  child.send(given);
  child.send({ token: given });
  return { origin, output: await outputWith(child, "\n") };
}

test("npm start makes its own token, whatever it receives", async (context) => {
  const session = fakeSession(context);
  const given = "x".repeat(43);
  const { origin, output } = await onFreePort((port) => startWithToken(context, session, given, port));
  assert.match(output, /^Open \S+#token=[\w-]{43}\nConfiguration: \S+\n$/);
  assert.ok(!output.includes(given));
  assert.equal((await fetch(`${origin}/api/session`, { headers: { Authorization: `Bearer ${given}` } })).status, 401);
});
