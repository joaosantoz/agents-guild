import assert from "node:assert/strict";
import { once } from "node:events";
import { copyFileSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { WebSocket } from "ws";
import type { AddBrowserAnswer, BrowsersView, EntryNumberAnswer } from "../contract/browsers.ts";
import { readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { createBrowsers } from "../server/core/team/browsers.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { browserRoutes, entryRoutes } from "../server/http/browsers.ts";
import { startServer } from "../server/http/server.ts";
import { createAccess } from "../server/security/access.ts";
import { createKeyProofs } from "../server/security/key-proofs.ts";
import { browserKey, signatureOf, type BrowserKey } from "./browser-keys.ts";
import { run } from "./running.ts";
import { fakeSession, until } from "./sessions.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";

const origin = "http://127.0.0.1:4317";
const otherOrigin = "https://guild.example.com";

const openAt5 = (folder: string, migrations = readMigrations()) => openTeam({ folder, now: () => 5, rules: deliveryRules, migrations });

type Reply = { readonly status: number; readonly code: string | undefined; readonly body: Readonly<Record<string, unknown>> };

async function world(context: TestContext, folder = join(temporaryFolder(context), "team")) {
  let time = 1_000_000;
  let elapsed = 0;
  let changes = 0;
  const shown: string[] = [];
  const log: string[] = [];
  const team = await openTeam({ folder, now: () => time, rules: deliveryRules });
  const access = createAccess({ allowedOrigins: [origin, otherOrigin], token: "a".repeat(43), onNewAddress: (next) => void shown.push(next) });
  const browsers = createBrowsers({ store: team.browsers, entries: { tokenOf: access.tokenOfBrowser, end: access.endBrowser, renewAddress: access.renewAddress }, now: () => time, changed: () => void (changes += 1) });
  const start = () => startServer({
    port: 0,
    access,
    page: new Map(),
    routes: browserRoutes(browsers),
    openRoutes: entryRoutes({ browsers, proofs: createKeyProofs(() => elapsed), server: team.id }),
    sockets: [{ pattern: "/api/echo", accept: (socket) => void socket.on("message", (data) => socket.send(String(data))) }],
    log: (entry) => void log.push(JSON.stringify(entry)),
  });
  const server = await start();
  let isClosed = false;
  const close = async () => {
    if (isClosed) return;
    isClosed = true;
    await server.close();
    await team.close();
  };
  context.after(close);

  const ask = async (method: string, path: string, { as, body, from = origin, port = server.port }: { readonly as?: string; readonly body?: unknown; readonly from?: string; readonly port?: number } = {}): Promise<Reply> => {
    const written = typeof body === "string" ? body : JSON.stringify(body);
    const text = body === undefined ? undefined : written;
    const headers = { Host: new URL(origin).host, Origin: from, ...(as === undefined ? {} : { Authorization: `Bearer ${as}` }), ...(text === undefined ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(text) }) };
    const asked = httpRequest({ port, method, path, headers, agent: false });
    asked.on("error", () => undefined);
    asked.end(text);
    const [answer] = (await once(asked, "response")) as [IncomingMessage];
    const chunks: Buffer[] = [];
    for await (const chunk of answer) chunks.push(chunk);
    const content = Buffer.concat(chunks).toString();
    const parsed = content === "" ? {} : JSON.parse(content);
    return { status: answer.statusCode ?? 0, code: parsed.error?.code, body: parsed };
  };
  const post = (path: string, as: string | undefined, body: unknown = {}, more: object = {}) => ask("POST", path, { ...(as === undefined ? {} : { as }), body, ...more });
  const address = () => shown.at(-1) ?? "a".repeat(43);
  const add = async (key: BrowserKey, name = "Safari on Mac", as = address()) => (await post("/api/browsers", as, { publicKey: key.publicKey, name })).body as AddBrowserAnswer & { readonly token: string };
  const number = async (more: object = {}) => (await post("/api/entry/number", undefined, {}, more)).body as EntryNumberAnswer;
  const enter = async (browser: number, key: BrowserKey, changed: { readonly number?: string; readonly server?: string; readonly signedOrigin?: string; readonly from?: string } = {}) => {
    const given = await number();
    const { number: used = given.number, server: signedServer = given.server, signedOrigin = origin, from = origin } = changed;
    return post("/api/entry", undefined, { browser, number: used, signature: signatureOf(key, signedServer, signedOrigin, used) }, { from });
  };
  const list = async (as: string) => (await ask("GET", "/api/browsers", { as })).body as unknown as BrowsersView;
  const open = async (as: string) => {
    const socket = new WebSocket(`ws://127.0.0.1:${server.port}/api/echo`, ["agents-guild", `token.${as}`], { origin, headers: { Host: new URL(origin).host } });
    context.after(() => socket.terminate());
    socket.on("error", () => undefined);
    await once(socket, "open");
    return socket;
  };
  return {
    team, folder, browsers, start, close, ask, post, add, number, enter, list, open, address, shown, log,
    changes: () => changes,
    at: (milliseconds: number) => void (time = milliseconds),
    later: (milliseconds: number) => void (elapsed += milliseconds),
  };
}

test("a browser is added with the address, and enters by its key after a restart with the same token in every window", async (context) => {
  const first = await world(context);
  const key = browserKey();
  const added = await first.post("/api/browsers", first.address(), { publicKey: key.publicKey, name: "Safari on Mac, in the Dock" });
  const { browser, token } = added.body as AddBrowserAnswer;
  assert.deepEqual([added.status, browser, typeof token], [201, 1, "string"]);
  first.at(2_000_000);
  const entered = await first.enter(1, key);
  assert.deepEqual([entered.status, entered.body], [200, { token }]);
  assert.deepEqual(await first.list(String(token)), {
    askedBy: "browser",
    browsers: [{ id: 1, name: "Safari on Mac, in the Dock", addedAtMilliseconds: 1_000_000, lastUsedAtMilliseconds: 2_000_000, removedAtMilliseconds: null, isThis: true, isSeen: true }],
  });
  assert.equal(first.changes(), 2);
  await first.close();
  const second = await world(context, first.folder);
  assert.equal((await second.ask("GET", "/api/browsers", { as: String(token) })).status, 401);
  const again = await second.enter(1, key);
  assert.equal(again.status, 200);
  assert.notEqual(again.body["token"], token);
  assert.equal((await second.list(String(again.body["token"]))).askedBy, "browser");
});

test("only the address adds a browser, with a key of P-256 and a name that can be read, up to 20", async (context) => {
  const { post, add, address, team, list, browsers } = await world(context);
  const key = browserKey();
  const { token } = await add(key);
  const other = { publicKey: browserKey().publicKey, name: "x" };
  assert.deepEqual([(await post("/api/browsers", token, other)).code, (await post("/api/browsers", undefined, other)).code], ["address_needed", "token_refused"]);
  assert.equal(browsers.add({ kind: "browser", browser: 1 }, { publicKey: Buffer.alloc(65), origin, name: "x" }).kind, "onlyWithAddress");
  const codes = await Promise.all([{ ...other, publicKey: browserKey("P-384").publicKey }, { ...other, publicKey: "AAAA" }, { ...other, name: "" }, { ...other, name: "x".repeat(81) }, { ...other, name: "a\u202eb" }, { ...other, name: " a" }, { name: "x" }, []].map(async (body) => (await post("/api/browsers", address(), body)).code));
  assert.deepEqual(codes, ["invalid_key", "invalid_key", "invalid_name", "invalid_name", "invalid_name", "invalid_name", "invalid_body", "invalid_body"]);
  // A lost answer: the key is there once, and only its owner receives a token.
  const again = await post("/api/browsers", address(), { publicKey: key.publicKey, name: "another name" });
  assert.deepEqual([again.status, again.body], [200, { browser: 1, token: null }]);
  for (let count = 2; count <= 20; count += 1) await add(browserKey());
  assert.equal((await post("/api/browsers", address(), other)).code, "too_many_browsers");
  assert.equal(team.browsers.list().length, 20);
  await post("/api/browsers/7/remove", address());
  assert.equal((await add(browserKey())).browser, 21);
  assert.equal((await list(address())).browsers.length, 21);
});

test("a number that was used, is late, or is of another server, origin or start is refused with the same answer as an unknown browser", async (context) => {
  const { add, enter, number, post, later, address, start, team } = await world(context);
  const key = browserKey();
  const { browser } = await add(key);
  const removed = browserKey();
  const second = await add(removed);
  await post(`/api/browsers/${second.browser}/remove`, address());
  const used = await number();
  assert.equal((await enter(browser, key, { number: used.number })).status, 200);
  const late = await number();
  later(60_000);
  const restarted = await start();
  context.after(() => restarted.close());
  const ofOtherStart = await number({ port: restarted.port });
  assert.equal(ofOtherStart.server, team.id);
  const refused = [
    await enter(browser, key, { number: used.number }),
    await enter(browser, key, { number: late.number }),
    await enter(browser, key, { number: ofOtherStart.number }),
    await enter(browser, key, { server: "another team" }),
    await enter(browser, key, { signedOrigin: otherOrigin }),
    // Allowed by the server, but this browser was added in the other one.
    await enter(browser, key, { signedOrigin: otherOrigin, from: otherOrigin }),
    await enter(browser, browserKey()),
    await enter(second.browser, removed),
    await enter(99, key),
  ];
  assert.deepEqual(refused.map(({ status, code }) => [status, code]), refused.map(() => [403, "browser_refused"]));
  assert.equal(new Set(refused.map(({ body }) => JSON.stringify(body))).size, 1);
  assert.equal((await enter(browser, key)).status, 200);
});

test("the two routes without a token check the place and the size, and are only POST", async (context) => {
  const { ask, post } = await world(context);
  for (const path of ["/api/entry/number", "/api/entry"]) {
    assert.equal((await post(path, undefined, {}, { from: "https://evil.example.com" })).code, "origin_refused");
    assert.equal((await post(path, undefined, { text: "x".repeat(4096) })).code, "body_too_large");
    assert.equal((await post(path, undefined, "{")).code, "invalid_body");
    assert.equal((await ask("GET", path)).status, 401);
  }
  assert.deepEqual(await Promise.all([{}, [], null, { browser: "1", number: "x", signature: "x" }, { browser: 0, number: "x", signature: "x" }, { browser: 1.5, number: "x", signature: "x" }, { browser: 1, number: "x" }].map(async (body) => (await post("/api/entry", undefined, body)).code)), Array(7).fill("invalid_body"));
});

test("Remove ends the browser, its connections and the old address, and it can't come back", async (context) => {
  const { add, enter, post, ask, open, list, address, shown, at } = await world(context);
  const [bad, good] = [browserKey(), browserKey()];
  const old = address();
  const removed = await add(bad);
  const kept = await add(good);
  const [page, own, other] = [await open(old), await open(removed.token), await open(kept.token)];
  const closed = Promise.all([once(page, "close"), once(own, "close")]);
  at(3_000_000);
  const answer = await post(`/api/browsers/${removed.browser}/remove`, kept.token);
  // The page that asked goes on with its own token, so it doesn't receive the one of the address.
  assert.deepEqual([answer.status, answer.body, shown.length], [200, { token: null }, 1]);
  await closed;
  const echo = once(other, "message");
  other.send("still here");
  assert.equal(String((await echo)[0]), "still here");
  assert.deepEqual([(await ask("GET", "/api/browsers", { as: removed.token })).status, (await ask("GET", "/api/browsers", { as: old })).status], [401, 401]);
  assert.equal((await post("/api/browsers", old, { publicKey: bad.publicKey, name: "x" })).status, 401);
  assert.equal((await enter(removed.browser, bad)).code, "browser_refused");
  const [row] = (await list(kept.token)).browsers;
  assert.deepEqual([row?.id, row?.addedAtMilliseconds, row?.removedAtMilliseconds], [removed.browser, 1_000_000, 3_000_000]);
  // A second click changes nothing more.
  assert.deepEqual([(await post(`/api/browsers/${removed.browser}/remove`, kept.token)).body, shown.length], [{ token: null }, 1]);
  assert.deepEqual(await Promise.all(["99", "0", "x", "1.5"].map(async (id) => (await post(`/api/browsers/${id}/remove`, kept.token)).code)), Array(4).fill("browser_not_found"));
});

test("a page that came by the address goes on with the new token after a Remove, and Remove all ends every browser", async (context) => {
  const { add, post, ask, address, shown, team, folder } = await world(context);
  const tokens = [(await add(browserKey())).token, (await add(browserKey())).token, (await add(browserKey())).token];
  const one = await post("/api/browsers/1/remove", address());
  assert.deepEqual(one.body, { token: shown[0] });
  const statuses = () => Promise.all(tokens.map(async (as) => (await ask("GET", "/api/browsers", { as })).status));
  assert.deepEqual(await statuses(), [401, 200, 200]);
  const all = await post("/api/browsers/remove-all", String(one.body["token"]));
  assert.deepEqual([all.body, shown.length], [{ token: shown[1] }, 2]);
  assert.deepEqual(await statuses(), [401, 401, 401]);
  assert.equal((await ask("GET", "/api/browsers", { as: String(all.body["token"]) })).status, 200);
  assert.deepEqual(team.browsers.list().map(({ removedAtMilliseconds }) => removedAtMilliseconds !== null), [true, true, true]);
  assert.deepEqual(rowsIn(join(folder, "team.db"), "select count(public_key) as keys from browser"), [[0]]);
  const last = await add(browserKey());
  // Another program wrote the removal, so the table has nothing left to remove.
  const [fifth, sixth] = [await add(browserKey()), await add(browserKey())];
  writeIn(join(folder, "team.db"), "update browser set removed_ms = 1, public_key = null where id in (5, 6)");
  await post("/api/browsers/5/remove", last.token);
  assert.deepEqual([(await ask("GET", "/api/browsers", { as: fifth.token })).status, (await ask("GET", "/api/browsers", { as: sixth.token })).status], [401, 200]);
  assert.deepEqual((await post("/api/browsers/remove-all", last.token)).body, { token: null });
  assert.equal((await ask("GET", "/api/browsers", { as: sixth.token })).status, 401);
});

test("each browser says for itself what it has seen, and a later one sees the others as new", async (context) => {
  const { add, post, list, address, browsers, folder } = await world(context);
  const first = await add(browserKey());
  const second = await add(browserKey());
  const unseen = async (as: string) => (await list(as)).browsers.filter(({ isSeen }) => !isSeen).map(({ id }) => id);
  assert.deepEqual([await unseen(first.token), await unseen(second.token), await unseen(address())], [[2], [1], [1, 2]]);
  assert.equal((await post("/api/browsers/seen", second.token, { upTo: 1 })).status, 204);
  assert.equal((await post("/api/browsers/seen", address(), { upTo: 2 })).status, 204);
  const third = await add(browserKey());
  assert.deepEqual([await unseen(first.token), await unseen(second.token), await unseen(third.token), await unseen(address())], [[2, 3], [3], [1, 2], [3]]);
  // One that doesn't exist yet can't come already seen, and an older answer takes nothing back.
  assert.deepEqual(await Promise.all([{ upTo: 4 }, { upTo: 0 }, { upTo: "3" }, {}].map(async (body) => (await post("/api/browsers/seen", first.token, body)).code)), ["browser_not_found", "invalid_body", "invalid_body", "invalid_body"]);
  await post("/api/browsers/seen", first.token, { upTo: 3 });
  await post("/api/browsers/seen", first.token, { upTo: 2 });
  assert.deepEqual(await unseen(first.token), []);
  // A row that another program wrote appears too.
  const before = browsers.revision();
  writeIn(join(folder, "team.db"), "insert into browser (public_key, origin, name, added_ms, last_used_ms) values (zeroblob(65), 'x', 'by hand', 1, 1)");
  assert.notEqual(browsers.revision(), before);
  assert.deepEqual(await unseen(first.token), [4]);
});

test("the list changes for the pages with an addition, an entry, a Remove and an answer", async (context) => {
  const { add, enter, post, browsers, changes, address } = await world(context);
  const key = browserKey();
  const seen: (string | null)[] = [browsers.revision()];
  const after = async (work: Promise<unknown>) => {
    const before = changes();
    await work;
    assert.equal(changes(), before + 1);
    seen.push(browsers.revision());
  };
  await after(add(key));
  await after(add(browserKey()));
  await after(post("/api/browsers/seen", address(), { upTo: 1 }));
  await after(post("/api/browsers/2/remove", address()));
  assert.equal(new Set(seen).size, seen.length);
  await after(enter(1, key));
});

test("no log has a number, a signature, a key or a token", async (context) => {
  const { add, enter, number, post, address, log } = await world(context);
  const key = browserKey();
  const old = address();
  const { token } = await add(key);
  const given = await number();
  await enter(1, key, { number: given.number });
  await enter(1, browserKey());
  await post("/api/browsers/1/remove", address());
  const text = log.join("\n");
  assert.match(text, /\/api\/entry\/number/);
  [old, token, given.number, key.publicKey, address()].forEach((secret) => assert.equal(text.includes(secret), false));
  assert.equal(log.every((line) => Object.keys(JSON.parse(line)).join() === "method,route,status"), true);
});

test("an update keeps the team and has no browser, and a restored copy comes without the ones of before", async (context) => {
  const root = temporaryFolder(context);
  const folder = join(root, "team");
  const older = await openAt5(folder, readMigrations().filter(({ number }) => number < 83));
  older.store.createProject({ name: "one", cardPrefix: "ONE" });
  await older.close();
  const team = await openAt5(folder);
  assert.deepEqual([team.id, team.store.projects().length, team.browsers.list()], [older.id, 1, []]);
  team.browsers.add({ publicKey: Buffer.alloc(65, 1), origin, name: "x" }, 20, 5);
  team.browsers.add({ publicKey: Buffer.alloc(65, 2), origin, name: "y" }, 20, 5);
  team.browsers.remove(2, 6);
  assert.equal((await team.store.copyDaily("2026-12-26")).kind, "made");
  await team.close();
  const copy = join(root, "restored");
  mkdirSync(copy, { mode: 0o700 });
  copyFileSync(join(folder, "copies", "team-2026-12-26.db"), join(copy, "team.db"));
  const restored = await openAt5(copy);
  assert.deepEqual([restored.browsers.list(), restored.store.projects().length], [[], 1]);
  assert.notEqual(restored.id, team.id);
  assert.equal((await restored.store.copyDaily("2026-12-27")).kind, "made");
  await restored.close();
  const same = await openAt5(folder);
  assert.equal(same.browsers.list().length, 2);
  await same.close();
});

test("every route of the application needs a token, except the two of the entry", async (context) => {
  const session = fakeSession(context);
  const server = await run(context, session, { team: { folder: `${session.folder}/team`, user: "zoe" } });
  const http = new URL("../server/http/", import.meta.url);
  const patterns = readdirSync(http).flatMap((file) => [...readFileSync(new URL(file, http), "utf8").matchAll(/["'`](\/api\/[^"'`\s]*)["'`]/g)].map(([, pattern = ""]) => pattern.replaceAll(/\$\{\w+\}/g, "x").replaceAll(/:\w+/g, "1")));
  assert.ok(patterns.length > 80 && patterns.includes("/api/browsers/1/remove"));
  const statusOf = async (path: string, method: string) => (await fetch(`${server.origin}${path}`, { method, headers: { Origin: server.origin, "Content-Type": "application/json" }, ...(method === "POST" ? { body: "{}" } : {}) })).status;
  const open: string[] = [];
  for (const path of new Set(patterns)) {
    for (const method of ["GET", "POST"]) {
      if ((await statusOf(path, method)) !== 401) open.push(`${method} ${path}`);
    }
  }
  assert.deepEqual(open.toSorted(), ["POST /api/entry", "POST /api/entry/number"]);
  await until(() => typeof server.states.at(-1)?.browsers === "string");
  const headers = { Authorization: `Bearer ${server.token}`, Origin: server.origin, "Content-Type": "application/json" };
  const added = await fetch(`${server.origin}/api/browsers`, { method: "POST", headers, body: JSON.stringify({ publicKey: browserKey().publicKey, name: "x" }) });
  assert.equal(added.status, 201);
  const removed = await fetch(`${server.origin}/api/browsers/1/remove`, { method: "POST", headers, body: "{}" });
  const { token } = (await removed.json()) as { readonly token: string };
  assert.equal((await fetch(`${server.origin}/api/session`, { headers })).status, 401);
  assert.equal((await fetch(`${server.origin}/api/session`, { headers: { Authorization: `Bearer ${token}` } })).status, 204);
  await until(() => server.output().endsWith(`Open ${server.origin}/#token=${token}\nConfiguration: ${session.folder}/config.json\n`));
  assert.equal(server.log().includes(token), false);
});
