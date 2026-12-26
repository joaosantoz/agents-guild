import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, linkSync, mkdirSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:net";
import { dirname } from "node:path";
import test, { type TestContext } from "node:test";
import type { ErrorAnswer } from "../contract/requests.ts";
import { createFiles, type FilesOptions } from "../server/adapters/files/files.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import { createOpenFile, longestPicture, longestText, type OpenFolder } from "../server/core/team/files.ts";
import { closedFileOf, hasClosedName } from "../server/core/team/closed-files.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { openCommandSocket } from "../server/http/command.ts";
import { fileRoute } from "../server/http/files.ts";
import { startServer } from "../server/http/server.ts";
import { exif, gif, jpeg, png, webp } from "./pictures.ts";
import { nobody } from "./command-team.ts";
import { temporaryFolder } from "./team-folders.ts";
import { accessOf } from "./access-of.ts";

const token = "made-up";
const nothing = (): void => undefined;
const origin = "http://127.0.0.1:4317";

type Opened = { readonly openFolders?: readonly OpenFolder[]; readonly foldersOfApp?: readonly string[] };

async function place(context: TestContext, options: FilesOptions = {}, folders: (root: string) => Opened = () => ({})) {
  const root = temporaryFolder(context);
  const folder = `${root}/maple`;
  mkdirSync(folder);
  mkdirSync(`${root}/outside`);
  writeFileSync(`${root}/outside/a.txt`, "outside");
  const team = await openTeam({ rules: deliveryRules, folder: `${root}/team`, now: Date.now });
  context.after(team.close);
  team.store.createProject({ name: "one", cardPrefix: "ONE" });
  assert.equal(team.store.createBot({ project: 1, name: "maple", agent: "claude", folder, description: "", reusesFolder: false }, 1).kind, "created");
  const log: string[] = [];
  const route = fileRoute(createOpenFile({ store: team.store, files: createFiles(options), openFolders: [], foldersOfApp: [`${root}/team`], ...folders(root) }));
  const server = await startServer({ port: 0, access: accessOf(origin, token), page: new Map(), routes: [route], sockets: [], log: (entry) => void log.push(JSON.stringify(entry)) });
  context.after(server.close);
  // fetch doesn't let a test choose the Host.
  const ask = async (path: string, { bot = "1", all = false, headers = {} }: { readonly bot?: string; readonly all?: boolean; readonly headers?: Readonly<Record<string, string>> } = {}) => {
    const { promise, resolve, reject } = Promise.withResolvers<{ status: number; type: string; headers: NodeJS.Dict<string | string[]>; body: Buffer; code: string | null }>();
    request({ port: server.port, host: "127.0.0.1", path: `/api/team/bots/${bot}/file?${new URLSearchParams({ path, ...(all && { folders: "all" }) })}`, headers: { Host: "127.0.0.1:4317", Authorization: `Bearer ${token}`, ...headers } }, async (response) => {
      const body = Buffer.concat(await response.toArray());
      const type = String(response.headers["content-type"]);
      const code = type.startsWith("application/json") ? (JSON.parse(body.toString()) as ErrorAnswer).error.code : null;
      resolve({ status: response.statusCode ?? 0, type, headers: response.headers, body, code });
    }).on("error", reject).end();
    return promise;
  };
  const refused = async (path: string) => {
    const { status, code } = await ask(path);
    return [status, code];
  };
  const fromAll = async (path: string, bot = "1") => {
    const { status, headers: { "file-path": realPath, "file-bot": owner }, body, code } = await ask(path, { bot, all: true });
    return code === null ? [body.toString(), decodeURIComponent(String(realPath)), owner ?? null] : [status, code];
  };
  const addBot = (name: string, project = 1) => {
    mkdirSync(`${root}/${name}/docs`, { recursive: true });
    writeFileSync(`${root}/${name}/docs/a.md`, name);
    assert.equal(team.store.createBot({ project, name, agent: "claude", folder: `${root}/${name}`, description: "", reusesFolder: false }, 1).kind, "created");
    return `${root}/${name}/docs/a.md`;
  };
  return { root, folder, team, ask, refused, fromAll, addBot, log };
}

test("a text and the four kinds of picture open, by a relative and by a whole path, with the type of their bytes", async (context) => {
  const { folder, ask } = await place(context);
  mkdirSync(`${folder}/docs`);
  const text = "olá, 日本\n";
  writeFileSync(`${folder}/docs/report.md`, text);
  const kinds = { "image/png": png(6, 4), "image/jpeg": jpeg(6, 4), "image/gif": gif(6, 4, { width: 6, height: 4 }), "image/webp": webp.lossy(6, 4) };
  for (const path of ["docs/report.md", "./docs/report.md", `${folder}/docs/report.md`]) {
    const { status, type, body } = await ask(path);
    assert.deepEqual([status, type, body.toString()], [200, "text/plain; charset=utf-8", text]);
  }
  for (const [expected, bytes] of Object.entries(kinds)) {
    // The name says another thing, and doesn't count.
    writeFileSync(`${folder}/picture.html`, bytes);
    const { status, type, headers, body } = await ask("picture.html");
    assert.deepEqual([status, type, body.equals(bytes), headers["picture-width"], headers["picture-height"]], [200, expected, true, "6", "4"]);
  }
  writeFileSync(`${folder}/empty`, "");
  assert.deepEqual([(await ask("empty")).status, (await ask("empty")).body.length], [200, 0]);
});

test("an HTML and an SVG with a script come as text, in an answer that runs nothing", async (context) => {
  const { folder, ask } = await place(context);
  for (const [name, text] of [["page.html", "<!doctype html><script>alert(1)</script>"], ["a.svg", "<svg xmlns='http://www.w3.org/2000/svg'><script>alert(1)</script></svg>"]] as const) {
    writeFileSync(`${folder}/${name}`, text);
    const { type, headers, body } = await ask(name);
    assert.deepEqual([type, body.toString()], ["text/plain; charset=utf-8", text]);
    assert.deepEqual([headers["content-security-policy"], headers["x-content-type-options"], headers["cache-control"], headers["cross-origin-resource-policy"]], ["default-src 'none'; sandbox", "nosniff", "no-store", "same-origin"]);
  }
});

test("a path that isn't in the folder is refused before the disk is touched", async (context) => {
  const { root, folder, refused } = await place(context, { read: () => assert.fail("the disk was touched") });
  for (const path of ["../outside/a.txt", "docs/../../outside/a.txt", "docs/../a.txt", `${folder}/../outside/a.txt`, `${root}/outside/a.txt`, `${folder}-2/a.txt`, folder, "/etc/hosts"]) assert.deepEqual(await refused(path), [403, "file_not_in_folder"], path);
  for (const path of ["", "a\0.txt", "a".repeat(4097), "é".repeat(2049)]) assert.deepEqual(await refused(path), [400, "invalid_path"], path.slice(0, 10));
});

test("a link that leaves the folder is refused, in the last part and in the middle, and one that stays opens", async (context) => {
  const { root, folder, ask, refused } = await place(context);
  symlinkSync(`${root}/outside/a.txt`, `${folder}/last`);
  symlinkSync(`${root}/outside`, `${folder}/middle`);
  writeFileSync(`${folder}/real.txt`, "inside");
  symlinkSync("real.txt", `${folder}/stays`);
  assert.deepEqual([await refused("last"), await refused("middle/a.txt")], [[403, "file_not_in_folder"], [403, "file_not_in_folder"]]);
  assert.equal((await ask("stays")).body.toString(), "inside");
});

test("a folder, a pipe, a socket and what doesn't exist are refused at once", async (context) => {
  const { folder, refused } = await place(context, { waitAtMost: 5000 });
  mkdirSync(`${folder}/docs`);
  writeFileSync(`${folder}/a.txt`, "a");
  execFileSync("mkfifo", [`${folder}/pipe`]);
  const socket = createServer().listen(`${folder}/s`);
  context.after(() => socket.close());
  await new Promise((resolve) => socket.once("listening", resolve));
  for (const path of ["docs", "docs/", "pipe", "s"]) assert.deepEqual(await refused(path), [409, "not_a_file"], path);
  for (const path of ["none.txt", "a.txt/more", "none/a.txt"]) assert.deepEqual(await refused(path), [404, "file_not_found"], path);
});

test("a file that is changed between the check and the opening isn't read", async (context) => {
  let change = nothing;
  const { root, folder, refused } = await place(context, { onChecked: () => change() });
  mkdirSync(`${folder}/docs`);
  const inTheMiddle: Readonly<Record<string, () => void>> = {
    "a link to outside": () => symlinkSync(`${root}/outside/a.txt`, `${folder}/docs/a.txt`),
    "another file": () => writeFileSync(`${folder}/docs/a.txt`, "another"),
    "a pipe": () => void execFileSync("mkfifo", [`${folder}/docs/a.txt`]),
    nothing,
  };
  for (const [name, put] of Object.entries(inTheMiddle)) {
    rmSync(`${folder}/docs/a.txt`, { force: true });
    writeFileSync(`${folder}/docs/a.txt`, "inside");
    change = () => {
      // The old file stays somewhere, so the new one can't have its number.
      renameSync(`${folder}/docs/a.txt`, `${folder}/${name}`);
      put();
    };
    assert.deepEqual(await refused("docs/a.txt"), [409, "file_changed"], name);
  }
});

test("a folder that is changed for a link between the check and the opening isn't followed, also to the same file", async (context) => {
  let change = nothing;
  const { root, folder, refused } = await place(context, { onChecked: () => change() });
  mkdirSync(`${folder}/docs`);
  writeFileSync(`${folder}/docs/a.txt`, "inside");
  // A second name of the same file, so only the link in the middle of the path shows the change.
  linkSync(`${folder}/docs/a.txt`, `${root}/outside/b.txt`);
  mkdirSync(`${root}/other`);
  linkSync(`${folder}/docs/a.txt`, `${root}/other/a.txt`);
  change = () => {
    renameSync(`${folder}/docs`, `${folder}/before`);
    symlinkSync(`${root}/other`, `${folder}/docs`);
  };
  assert.deepEqual(await refused("docs/a.txt"), [409, "file_changed"]);
});

test("the folder of the bot must still be the real one, and the files of a removed bot open while it is", async (context) => {
  const { root, folder, team, ask, refused } = await place(context);
  writeFileSync(`${folder}/a.txt`, "inside");
  assert.equal(team.store.removeBot(1, 2), "removed");
  assert.equal((await ask("a.txt")).body.toString(), "inside");
  renameSync(folder, `${root}/moved`);
  assert.deepEqual(await refused("a.txt"), [409, "folder_gone"]);
  symlinkSync(`${root}/moved`, folder);
  assert.deepEqual(await refused("a.txt"), [409, "folder_gone"]);
  for (const bot of ["2", "0", "x"]) assert.equal((await ask("a.txt", { bot })).code, "bot_not_found");
});

test("a text has up to 1 MB and a picture up to 10 MB", async (context) => {
  const { folder, ask, refused } = await place(context);
  writeFileSync(`${folder}/a.txt`, "a".repeat(longestText));
  assert.equal((await ask("a.txt")).body.length, longestText);
  writeFileSync(`${folder}/a.txt`, "a".repeat(longestText + 1));
  assert.deepEqual(await refused("a.txt"), [413, "file_too_large"]);
  writeFileSync(`${folder}/a.png`, png(6, 4));
  truncateSync(`${folder}/a.png`, longestPicture);
  assert.equal((await ask("a.png")).body.length, longestPicture);
  truncateSync(`${folder}/a.png`, longestPicture + 1);
  assert.deepEqual(await refused("a.png"), [413, "file_too_large"]);
});

test("a picture with up to 50 million points opens with the size that the user sees, and a damaged one is refused", async (context) => {
  const { folder, ask, refused } = await place(context);
  writeFileSync(`${folder}/a`, png(10_000, 5000, { before: exif(6) }));
  const { status, headers } = await ask("a");
  assert.deepEqual([status, headers["picture-width"], headers["picture-height"]], [200, "5000", "10000"]);
  writeFileSync(`${folder}/a`, png(10_000, 5001));
  assert.deepEqual(await refused("a"), [413, "picture_too_many_points"]);
  writeFileSync(`${folder}/a`, png(6, 4).subarray(0, 20));
  assert.deepEqual(await refused("a"), [415, "picture_damaged"]);
});

test("a file that grows while it is read is refused, and isn't cut", async (context) => {
  const { folder } = await place(context);
  writeFileSync(`${folder}/a.log`, "12345678");
  const grown = await createFiles().read(folder, `${folder}/a.log`, () => {
    writeFileSync(`${folder}/a.log`, "123456789");
    return 8;
  });
  assert.deepEqual(grown, { kind: "tooLarge" });
});

test("what isn't a text or a known picture, and what can't be read, are told apart", { skip: process.getuid?.() === 0 && "root reads every file" }, async (context) => {
  const { folder, refused } = await place(context);
  for (const bytes of [Buffer.from("a\0b"), Buffer.from([0x61, 0xff, 0x62]), Buffer.from("RIFF\0\0\0\0WAVE"), Buffer.from("%PDF-1.7\n\xe2", "latin1")]) {
    writeFileSync(`${folder}/a`, bytes);
    assert.deepEqual(await refused("a"), [415, "file_not_shown"]);
  }
  chmodSync(`${folder}/a`, 0o000);
  assert.deepEqual(await refused("a"), [503, "file_unreadable"]);
});

test("two files are read at once, the others wait for a time, and a reading that hangs keeps its place", async () => {
  const running: { readonly path: string; readonly end: () => void }[] = [];
  const files = createFiles({ waitAtMost: 200, read: (_folder, path) => new Promise((resolve) => running.push({ path, end: () => resolve({ path, bytes: Buffer.from(path) }) })) });
  const ask = (path: string) => files.read("/f", path, () => 1).then((file) => (file.kind === "read" ? Buffer.from(file.bytes).toString() : file.kind));
  const paths = () => running.map(({ path }) => path);
  const [a, b, c, d] = [ask("a"), ask("b"), ask("c"), ask("d")];
  assert.deepEqual(paths(), ["a", "b"]);
  running[0]?.end();
  assert.equal(await a, "a");
  await new Promise(setImmediate);
  assert.deepEqual(paths(), ["a", "b", "c"]);
  assert.deepEqual(await Promise.all([b, c, d]), ["unreadable", "unreadable", "busy"]);
  assert.equal(await ask("e"), "busy");
  running[1]?.end();
  await new Promise(setImmediate);
  const f = ask("f");
  assert.deepEqual(paths(), ["a", "b", "c", "f"]);
  running[3]?.end();
  assert.equal(await f, "f");
});

test("a file of another bot of the project opens only when every folder is asked, with its real path and its bot", async (context) => {
  const { root, folder, team, fromAll, refused, addBot } = await place(context);
  const design = addBot("café");
  team.store.createProject({ name: "two", cardPrefix: "TWO" });
  const foreign = addBot("other", 2);
  writeFileSync(`${folder}/a.md`, "own");
  symlinkSync("docs/a.md", `${root}/café/link.md`);
  assert.deepEqual([await fromAll(design), await fromAll(`${root}/café/link.md`)], [["café", design, "2"], ["café", design, "2"]]);
  assert.deepEqual([await fromAll("a.md"), await fromAll(`${folder}/a.md`, "2")], [["own", `${folder}/a.md`, "1"], ["own", `${folder}/a.md`, "1"]]);
  assert.deepEqual(await refused(design), [403, "file_not_in_folder"]);
  for (const path of [foreign, `${root}/outside/a.txt`, `${root}/café-2/a.md`, `${root}/café`]) assert.deepEqual(await fromAll(path), [403, "file_not_in_folders"], path);
  for (const path of ["../café/docs/a.md", `${root}/café/../outside/a.txt`]) assert.deepEqual(await fromAll(path), [403, "file_not_in_folder"], path);
  symlinkSync(foreign, `${root}/café/leaves.md`);
  assert.deepEqual(await fromAll(`${root}/café/leaves.md`), [403, "file_not_in_folder"]);
});

test("a file of another bot that is changed for a link before the opening isn't read", async (context) => {
  let change = nothing;
  const { root, fromAll, addBot } = await place(context, { onChecked: () => change() });
  const design = addBot("biscuit");
  change = () => {
    renameSync(design, `${design}.old`);
    symlinkSync(`${root}/outside/a.txt`, design);
  };
  assert.deepEqual(await fromAll(design), [409, "file_changed"]);
});

test("the folder of a removed bot, or one that is gone, gives a reason, and a new bot in the folder opens it", async (context) => {
  const { root, team, fromAll, addBot } = await place(context);
  const design = addBot("biscuit");
  assert.equal(team.store.removeBot(2, 2), "removed");
  assert.deepEqual([await fromAll(design), await fromAll(design, "2")], [[409, "folder_of_removed_bot"], ["biscuit", design, "2"]]);
  assert.equal(team.store.createBot({ project: 1, name: "new", agent: "claude", folder: `${root}/biscuit`, description: "", reusesFolder: true }, 3).kind, "created");
  assert.deepEqual(await fromAll(design), ["biscuit", design, "3"]);
  renameSync(`${root}/biscuit`, `${root}/moved`);
  assert.deepEqual(await fromAll(design), [409, "folder_gone"]);
});

test("a folder of the configuration opens, also by a path with a link and when it has the folder of a removed bot", async (context) => {
  const { root, team, ask, fromAll, addBot } = await place(context, {}, (above) => ({ openFolders: [{ written: `${above}/alias`, real: `${above}/shared` }] }));
  mkdirSync(`${root}/shared`);
  symlinkSync(`${root}/shared`, `${root}/alias`);
  writeFileSync(`${root}/shared/a.md`, "shared");
  for (const path of [`${root}/shared/a.md`, `${root}/alias/a.md`]) assert.deepEqual(await fromAll(path), ["shared", `${root}/shared/a.md`, null]);
  assert.equal((await ask(`${root}/shared/a.md`)).code, "file_not_in_folder");
  symlinkSync(`${root}/outside/a.txt`, `${root}/shared/leaves`);
  assert.deepEqual(await fromAll(`${root}/shared/leaves`), [403, "file_not_in_folder"]);
  const design = addBot("shared/biscuit");
  assert.deepEqual(await fromAll(design), ["shared/biscuit", design, "2"]);
  team.store.removeBot(2, 2);
  assert.deepEqual(await fromAll(design), ["shared/biscuit", design, null]);
});

const closedNames = [".env", ".ENV", ".git/config", "docs/.ssh/a", "a.pem", "A.KEY", "a.p12", "a.pfx", "id_rsa", "ID_ED25519", "credentials", "docs/credentials.json"];

test("a name that can have a secret is refused in every folder, also by a link, before the file is opened", async (context) => {
  const { root, folder, refused, fromAll, addBot } = await place(context, { onChecked: () => assert.fail("the file was going to be opened") });
  addBot("biscuit");
  for (const here of [folder, `${root}/biscuit`]) {
    for (const [index, name] of closedNames.entries()) {
      mkdirSync(dirname(`${here}/${name}`), { recursive: true });
      writeFileSync(`${here}/${name}`, "secret");
      symlinkSync(`${here}/${name}`, `${here}/link-${index}`);
      assert.deepEqual([await fromAll(`${here}/${name}`), await fromAll(`${here}/link-${index}`)], [[403, "file_kind_closed"], [403, "file_kind_closed"]], name);
    }
  }
  assert.deepEqual([await refused(".env"), await refused("link-0")], [[403, "file_kind_closed"], [403, "file_kind_closed"]]);
});

test("a common name isn't taken for a secret, and a dot above the folder of the bot doesn't count", () => {
  for (const name of ["a.md", "./docs/a.md", "keys.md", "monkey", "id_rsa.md", "credentials.ts", "a.env"]) assert.equal(hasClosedName("/home/.bots/maple", `/home/.bots/maple/${name}`), false, name);
});

test("the folders of the app never open, and a bot beside the configuration does", async (context) => {
  const { root, folder, fromAll, refused } = await place(context, {}, (above) => ({ openFolders: [{ written: above, real: above }], foldersOfApp: [`${above}/team`, `${above}/maple/Setup`] }));
  mkdirSync(`${folder}/Setup`);
  writeFileSync(`${folder}/Setup/config.json`, "{}");
  writeFileSync(`${folder}/a.md`, "own");
  symlinkSync(`${root}/team/note`, `${root}/outside/link`);
  writeFileSync(`${root}/team/note`, "data");
  for (const path of [`${root}/team/note`, `${root}/TEAM/note`, `${root}/outside/link`, `${folder}/Setup/config.json`]) assert.deepEqual(await fromAll(path), [403, "file_of_app"], path);
  assert.deepEqual([await refused("Setup/config.json"), await fromAll("a.md")], [[403, "file_of_app"], ["own", `${folder}/a.md`, "1"]]);
  assert.equal(closedFileOf("/trial/maple", "/trial/maple/a.md", ["/trial"]), null);
  assert.equal(closedFileOf("/trial", "/trial/a.md", ["/trial"]), "fileOfApp");
});

test("only the page of the user can ask, and the log has no path", async (context) => {
  const { folder, ask, log } = await place(context);
  writeFileSync(`${folder}/secret-name.txt`, "inside");
  const codeWith = async (headers: Readonly<Record<string, string>>) => (await ask("secret-name.txt", { headers })).code;
  assert.deepEqual([await codeWith({ Authorization: "" }), await codeWith({ Authorization: "Bearer other" }), await codeWith({ Origin: "https://evil.example.com" }), await codeWith({ Host: "evil.example.com" })], ["token_refused", "token_refused", "origin_refused", "host_refused"]);
  assert.equal((await ask("secret-name.txt")).status, 200);
  assert.equal(log.at(-1), JSON.stringify({ method: "GET", route: "/api/team/bots/:id/file", status: 200 }));
  assert.doesNotMatch(log.join(), /secret-name/);
});

test("the socket of the bots has no way to ask for a file", async (context) => {
  const root = temporaryFolder(context);
  const socket = await openCommandSocket({ folder: root, client: "/none", ...nobody, command: () => assert.fail("a command arrived"), log: () => undefined });
  context.after(socket.close);
  const statusOf = (method: string, path: string, body?: object) => {
    const { promise, resolve, reject } = Promise.withResolvers<number | undefined>();
    request({ socketPath: `${root}/team.sock`, method, path, headers: { Authorization: `Bearer ${token}` } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on("error", reject).end(body && JSON.stringify(body));
    return promise;
  };
  assert.equal(await statusOf("GET", "/api/team/bots/1/file?path=a.txt"), 404);
  for (const kind of ["file", "open", "read"]) assert.equal(await statusOf("POST", "/command", { action: { kind, bot: 1, path: "a.txt" } }), 400, kind);
});
