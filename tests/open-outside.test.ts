import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import test, { type TestContext } from "node:test";
import { createLinuxOpener, createMacOpener, fileOpenerOf } from "../server/adapters/desktop/opener.ts";
import { createFiles } from "../server/adapters/files/files.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { FileOpener, Opening } from "../server/core/ports/file-opener.ts";
import { createOpenOutside, sameClickMilliseconds } from "../server/core/team/open-outside.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { openCommandSocket } from "../server/http/command.ts";
import { fileRoute, openFileRoute } from "../server/http/files.ts";
import { startServer } from "../server/http/server.ts";
import { nobody } from "./command-team.ts";
import { gif, jpeg, png, webp } from "./pictures.ts";
import { until } from "./sessions.ts";
import { temporaryFolder } from "./team-folders.ts";
import { accessOf } from "./access-of.ts";

const token = "made-up";
const origin = "http://127.0.0.1:4317";
const nothing = (): void => undefined;
const page = "<!doctype html><title>a</title>";

type Options = { readonly onChecked?: () => void; readonly answer?: () => Promise<Opening>; readonly hasOpener?: boolean };

// The opener only keeps what it received: nothing opens in a test.
async function place(context: TestContext, { onChecked = nothing, answer = async () => "opened", hasOpener = true }: Options = {}) {
  const root = temporaryFolder(context);
  const folder = `${root}/maple`;
  for (const one of ["maple", "biscuit", "outside", "shared", "shared/app"]) mkdirSync(`${root}/${one}`);
  const team = await openTeam({ rules: deliveryRules, folder: `${root}/team`, now: Date.now });
  context.after(team.close);
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  for (const name of ["maple", "biscuit"]) assert.equal(team.store.createBot({ project: 1, name, agent: "claude", folder: `${root}/${name}`, description: "", reusesFolder: false }, 1).kind, "created");
  const opened: string[] = [];
  const log: string[] = [];
  let time = 0;
  const opener: FileOpener = {
    open: (path) => {
      opened.push(path);
      return answer();
    },
  };
  const options = { store: team.store, openFolders: [{ written: `${root}/shared`, real: `${root}/shared` }], foldersOfApp: [`${root}/team`, `${root}/shared/app`] };
  const route = openFileRoute(createOpenOutside({ ...options, files: createFiles({ onChecked }), opener: hasOpener ? opener : null, now: () => time }));
  const reading = fileRoute(() => assert.fail("a file was read"));
  const server = await startServer({ port: 0, access: accessOf(origin, token), page: new Map(), routes: [route, reading], sockets: [], log: (entry) => void log.push(JSON.stringify(entry)) });
  context.after(server.close);
  const ask = async (body: unknown, { bot = "1", headers = {}, method = "POST", route: asked = "open-file" }: { readonly bot?: string; readonly headers?: Readonly<Record<string, string>>; readonly method?: string; readonly route?: string } = {}) => {
    const { promise, resolve, reject } = Promise.withResolvers<readonly [number | undefined, unknown]>();
    request({ port: server.port, host: "127.0.0.1", method, path: `/api/team/bots/${bot}/${asked}`, headers: { Host: "127.0.0.1:4317", Origin: origin, Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...headers } }, async (response) => {
      const answered = JSON.parse(Buffer.concat(await response.toArray()).toString()) as { readonly path?: string; readonly error?: { readonly code: string } };
      resolve([response.statusCode, answered.error?.code ?? answered.path]);
    }).on("error", reject).end(method === "POST" ? JSON.stringify(body) : undefined);
    return promise;
  };
  const open = (path: string) => ask({ path, folders: "all" });
  const write = (path: string, content: string | Uint8Array = page) => {
    const whole = path.startsWith("/") ? path : `${folder}/${path}`;
    writeFileSync(whole, content);
    return whole;
  };
  return { root, folder, team, ask, open, write, opened, log, advance: (milliseconds: number) => void (time += milliseconds) };
}

test("each kind of the list opens by its real path, also with spaces, accents and capitals", async (context) => {
  const { root, folder, open, write, opened } = await place(context);
  const contents: Readonly<Record<string, string | Uint8Array>> = {
    "a.html": `\ufeff\n${page}`,
    "a.htm": page,
    "a.svg": '<?xml version="1.0"?><svg/>',
    "a.png": png(6, 4),
    "a.jpg": jpeg(6, 4),
    "a.jpeg": jpeg(6, 4),
    "a.gif": gif(6, 4, { width: 6, height: 4 }),
    "a.webp": webp.lossy(6, 4),
    "a.pdf": Buffer.from("%PDF-1.7\n\xe2\0", "latin1"),
    "a.txt": "",
    // The last letter of the bytes that are read is cut.
    "a.md": `a${"é".repeat(4096)}`,
    "a.csv": "a,b",
    "a.json": "{}",
    "a.log": "a",
    "olá, índex 1.HTML": page,
  };
  const paths = Object.entries(contents).map(([name, content]) => write(name, content));
  for (const path of paths) assert.deepEqual(await open(path), [200, path]);
  symlinkSync(`${folder}/a.html`, `${folder}/link.txt`);
  const others = [write(`${root}/biscuit/b.html`), write(`${root}/shared/c.html`)];
  assert.deepEqual([await open("a.html"), await open("link.txt"), await open(others[0] ?? ""), await open(others[1] ?? "")], [[200, paths[0]], [200, paths[0]], [200, others[0]], [200, others[1]]]);
  assert.deepEqual(opened, [...paths, ...others]);
});

test("a script, a program, a link to one, a secret, a file outside and a folder are never opened", async (context) => {
  const { root, folder, open, ask, write, opened } = await place(context);
  const script = "#!/bin/sh\ntouch ran\n";
  for (const name of ["a.sh", "a.command", "a.js", "a.webloc", "a.desktop", "a.html.command", "script", "html", "a.", "a.html ", "a.constructor"]) {
    write(name, name.endsWith("command") ? script : page);
    chmodSync(`${folder}/${name}`, 0o755);
    assert.deepEqual(await open(name), [415, "file_kind_not_opened"], name);
  }
  symlinkSync(`${folder}/a.command`, `${folder}/link.html`);
  assert.deepEqual(await open("link.html"), [415, "file_kind_not_opened"]);
  for (const [name, content] of [["x.png", script], ["x.html", script], ["x.pdf", script], ["x.gif", png(6, 4)], ["y.html", ""], ["y.txt", "a\0b"], ["z.txt", Buffer.from([0x61, 0xff])], ["alias.txt", "book\0\0\0\0mark"]] as const) {
    write(name, content);
    assert.deepEqual(await open(name), [415, "file_kind_different"], name);
  }
  mkdirSync(`${folder}/folder.html`);
  assert.deepEqual([await open("folder.html"), await open("none.html")], [[409, "not_a_file"], [404, "file_not_found"]]);
  write(".hidden.html");
  write("credentials.json", "{}");
  symlinkSync(`${folder}/credentials.json`, `${folder}/safe.json`);
  for (const path of [".hidden.html", "credentials.json", "safe.json"]) assert.deepEqual(await open(path), [403, "file_kind_closed"], path);
  const outside = write(`${root}/outside/a.html`);
  symlinkSync(outside, `${folder}/leaves.html`);
  assert.deepEqual([await open(outside), await open("../outside/a.html"), await open("leaves.html"), await open(write(`${root}/shared/app/a.html`))], [[403, "file_not_in_folders"], [403, "file_not_in_folder"], [403, "file_not_in_folder"], [403, "file_of_app"]]);
  const ofOther = write(`${root}/biscuit/a.html`);
  assert.deepEqual([await ask({ path: ofOther }), await ask({ path: "a.html" }, { bot: "9" }), await ask({ path: "a.html" }, { bot: "x" })], [[403, "file_not_in_folder"], [404, "bot_not_found"], [404, "bot_not_found"]]);
  for (const body of [{}, null, { path: 1 }, { path: "" }, { path: "a\0.html" }]) assert.deepEqual(await ask(body), [400, "invalid_path"]);
  assert.deepEqual(opened, []);
});

test("a file that is changed for a link while it is checked isn't opened", async (context) => {
  let change = nothing;
  const { folder, open, write, opened } = await place(context, { onChecked: () => change() });
  write("a.html");
  write("a.command");
  change = () => {
    renameSync(`${folder}/a.html`, `${folder}/before.html`);
    symlinkSync(`${folder}/a.command`, `${folder}/a.html`);
  };
  assert.deepEqual([await open("a.html"), opened], [[409, "file_changed"], []]);
});

test("two equal requests within a second open once, also while the first one runs, and get the same answer", async (context) => {
  const waiting: ((opening: Opening) => void)[] = [];
  const { open, write, opened, advance } = await place(context, { answer: () => new Promise((resolve) => waiting.push(resolve)) });
  const [first, other] = [write("a.html"), write("b.html")];
  const both = [open(first), open("./a.html")];
  await until(() => waiting.length === 1);
  advance(sameClickMilliseconds - 1);
  const third = open(first);
  const another = open(other);
  await until(() => waiting.length === 2);
  waiting.forEach((answer) => answer("refused"));
  assert.deepEqual(await Promise.all([...both, third, another]), [first, first, first, other].map(() => [503, "file_not_opened"]));
  assert.deepEqual(opened, [first, other]);
  advance(1);
  const later = open(first);
  await until(() => waiting.length === 3);
  waiting.at(-1)?.("opened");
  assert.deepEqual([await later, opened.length], [[200, first], 3]);
});

test("the page learns why nothing opened: another program was chosen for the file, or the server has no screen", async (context) => {
  const chosen = await place(context, { answer: async () => "ownProgram" });
  chosen.write("a.html");
  assert.deepEqual(await chosen.open("a.html"), [409, "file_has_own_program"]);
  const remote = await place(context, { hasOpener: false });
  remote.write("a.html");
  assert.deepEqual([await remote.open("a.html"), await remote.open(".env")], [[501, "cannot_open_here"], [403, "file_kind_closed"]]);
});

test("only the page of the user can ask, an opened page can't, and the log has no path", async (context) => {
  const { ask, write, opened, log } = await place(context);
  write("secret-name.html");
  const codeWith = async (headers: Readonly<Record<string, string>>, more = {}) => (await ask({ path: "secret-name.html" }, { headers, ...more }))[1];
  assert.deepEqual([await codeWith({ Authorization: "" }), await codeWith({ Origin: "https://evil.example.com" }), await codeWith({ Host: "evil.example.com" })], ["token_refused", "origin_refused", "host_refused"]);
  // A page that opens as file:// sends this origin, even if it knew the token.
  assert.deepEqual([await codeWith({ Origin: "null" }), await codeWith({ Origin: "null" }, { method: "GET", route: "file?path=a" })], ["origin_refused", "origin_refused"]);
  assert.equal(await codeWith({}, { method: "GET" }), "wrong_method");
  assert.deepEqual(opened, []);
  assert.equal((await ask({ path: "secret-name.html" }))[0], 200);
  assert.equal(log.at(-1), JSON.stringify({ method: "POST", route: "/api/team/bots/:id/open-file", status: 200 }));
  assert.doesNotMatch(log.join(), /secret-name/);
});

test("the socket of the bots has no way to open a file", async (context) => {
  const root = temporaryFolder(context);
  const socket = await openCommandSocket({ folder: root, client: "/none", ...nobody, command: () => assert.fail("a command arrived"), log: () => undefined });
  context.after(socket.close);
  const statusOf = (path: string, body: object) => {
    const { promise, resolve, reject } = Promise.withResolvers<number | undefined>();
    request({ socketPath: `${root}/team.sock`, method: "POST", path, headers: { Authorization: `Bearer ${token}` } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on("error", reject).end(JSON.stringify(body));
    return promise;
  };
  assert.equal(await statusOf("/api/team/bots/1/open-file", { path: "a.html" }), 404);
  for (const kind of ["open-file", "openFile"]) assert.equal(await statusOf("/command", { action: { kind, bot: 1, path: "a.html" } }), 400, kind);
});

function programs(context: TestContext, scripts: Readonly<Record<string, string>>) {
  const folder = temporaryFolder(context);
  const path = (name: string) => `${folder}/${name}`;
  for (const [name, script] of Object.entries(scripts)) {
    writeFileSync(path(name), `#!/bin/sh\n${script.replaceAll("FOLDER", folder)}\n`);
    chmodSync(path(name), 0o755);
  }
  return { path, textOf: (name: string) => (existsSync(path(name)) ? readFileSync(path(name), "utf8") : null) };
}

const keeps = `printf '%s|' "$#" "$@" > FOLDER/received\n/usr/bin/env > FOLDER/environment`;
const strange = "/f/a $(touch ran); 'b' \"é\".html";

test("on macOS the path goes as one argument, without a shell and without the variables of the server", async (context) => {
  process.env["MADE_UP_SECRET"] = "secret";
  context.after(() => delete process.env["MADE_UP_SECRET"]);
  const { path, textOf } = programs(context, { open: keeps, xattr: "echo com.apple.quarantine" });
  assert.equal(await createMacOpener({ open: path("open"), xattr: path("xattr") }).open(strange), "opened");
  assert.equal(textOf("received"), `1|${strange}|`);
  assert.doesNotMatch(textOf("environment") ?? "", /secret|HOME=/);
});

test("on macOS a file with a program of its own isn't opened, and neither is one whose marks can't be read", async (context) => {
  const { path, textOf } = programs(context, { open: keeps, choice: "echo com.apple.quarantine\necho com.apple.LaunchServices.OpenWith", fork: "echo com.apple.ResourceFork", fails: "exit 1", none: "exit 0", slow: "exec /bin/sleep 20" });
  const openWith = (xattr: string, open = "open", timeLimit = 10_000) => createMacOpener({ open: path(open), xattr: path(xattr), timeLimit }).open("/f/a.html");
  assert.deepEqual([await openWith("choice"), await openWith("fork"), await openWith("fails"), await openWith("missing"), await openWith("slow", "open", 200)], ["ownProgram", "ownProgram", "refused", "refused", "refused"]);
  assert.equal(textOf("received"), null);
  assert.deepEqual([await openWith("none", "fails"), await openWith("none", "missing"), await openWith("none", "slow", 200), await openWith("none")], ["refused", "refused", "refused", "opened"]);
});

test("on Linux the program gets only what finds the screen, and one that stays open counts as opened", async (context) => {
  const { path, textOf } = programs(context, { open: keeps, fails: "exit 3", stays: "/bin/sleep 1\ntouch FOLDER/ended" });
  const openWith = (name: string, startLimit = 5000) => createLinuxOpener({ environment: { PATH: "/usr/bin:/bin", DISPLAY: ":1", MADE_UP_SECRET: "secret" }, open: path(name), startLimit }).open(strange);
  assert.deepEqual([await openWith("open"), await openWith("fails"), await openWith("missing"), await openWith("stays", 50)], ["opened", "refused", "refused", "opened"]);
  assert.equal(textOf("received"), `1|${strange}|`);
  assert.match(textOf("environment") ?? "", /^DISPLAY=:1$/m);
  assert.doesNotMatch(textOf("environment") ?? "", /secret/);
  await until(() => textOf("ended") !== null);
});

const has = (platform: NodeJS.Platform, environment: Readonly<Record<string, string>>) => fileOpenerOf(platform, environment) !== null;

test("a server without a screen, or started through SSH, has nothing that opens a file", () => {
  assert.deepEqual([has("darwin", {}), has("linux", { DISPLAY: ":0" }), has("linux", { WAYLAND_DISPLAY: "wayland-0" })], [true, true, true]);
  assert.deepEqual([has("linux", {}), has("win32", { DISPLAY: ":0" }), has("darwin", { SSH_CONNECTION: "a" }), has("linux", { DISPLAY: ":0", SSH_CONNECTION: "a" })], [false, false, false, false]);
});
