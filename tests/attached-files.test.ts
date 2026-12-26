import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test, { type TestContext } from "node:test";
import { longestAttachedPdf, longestAttachedText } from "../contract/attached-files.ts";
import type { ErrorAnswer } from "../contract/requests.ts";
import { createFiles } from "../server/adapters/files/files.ts";
import { createImageFiles } from "../server/adapters/files/images.ts";
import { migrate, readMigrations } from "../server/adapters/sqlite/migrations.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { ImageFiles, ImageStore } from "../server/core/ports/images.ts";
import { attachedContentOf, endingOfFile, fileNameOf } from "../server/core/team/attached-files.ts";
import { createImages } from "../server/core/team/images.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { attachedFileRoutes } from "../server/http/attached-files.ts";
import { imageRoutes } from "../server/http/images.ts";
import { startServer } from "../server/http/server.ts";
import { png } from "./pictures.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";
import { accessOf } from "./access-of.ts";

const token = "made-up";
const origin = "http://127.0.0.1:4317";
const valid = { Host: "127.0.0.1:4317", Authorization: `Bearer ${token}`, Origin: origin, "Content-Type": "application/octet-stream" };
const idOf = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const one = idOf(1);
const notes = Buffer.from("# Notes\n\nção\n");
const pdf = Buffer.concat([Buffer.from("%PDF-1.7\n"), Buffer.from([0, 1, 2, 255])]);

const kindOf = (bytes: Uint8Array) => attachedContentOf(bytes).kind;
const ofLength = (start: string, length: number) => kindOf(Buffer.concat([Buffer.from(start), Buffer.alloc(length - start.length, "a")]));

type Changes = { readonly files?: (files: ImageFiles) => Partial<ImageFiles>; readonly store?: (store: ImageStore) => Partial<ImageStore> };

async function opened(context: TestContext, root: string, { files: changeFiles = () => ({}), store: changeStore = () => ({}) }: Changes = {}) {
  const team = await openTeam({ rules: deliveryRules, folder: `${root}/team`, now: Date.now });
  const errors: unknown[] = [];
  const files = createImageFiles({ folder: team.imagesFolder, ofBots: team.botImagesFolder, files: createFiles(), longest: longestAttachedPdf });
  const images = createImages({ store: { ...team.images, ...changeStore(team.images) }, files: { ...files, ...changeFiles(files) }, now: () => 7, onError: (error) => void errors.push(error) });
  await images.start();
  const server = await startServer({ port: 0, access: accessOf(origin, token), page: new Map(), routes: [...imageRoutes(images), ...attachedFileRoutes(images)], sockets: [], log: () => undefined });
  let isClosed = false;
  const close = async () => {
    if (isClosed) return;
    isClosed = true;
    await server.close();
    await team.close();
  };
  context.after(close);
  const ask = async (method: "GET" | "POST", path: string, body: Uint8Array | string = "", headers: Readonly<Record<string, string>> = valid) => {
    const { promise, resolve, reject } = Promise.withResolvers<{ status: number; type: string; headers: NodeJS.Dict<string | string[]>; body: Buffer; code: string | null }>();
    request({ port: server.port, host: "127.0.0.1", method, path: path.startsWith("/") ? path : `/api/team/files/${path}`, headers }, async (response) => {
      const answer = Buffer.concat(await response.toArray());
      const status = response.statusCode ?? 0;
      resolve({ status, type: String(response.headers["content-type"]), headers: response.headers, body: answer, code: status >= 400 ? (JSON.parse(answer.toString()) as ErrorAnswer).error.code : null });
    }).on("error", reject).end(body);
    return promise;
  };
  const save = (bytes: Uint8Array, name = "notes.md", id = one) => ask("POST", `${id}?name=${encodeURIComponent(name)}`, bytes);
  const remove = (id = one, body: unknown = {}) => ask("POST", `${id}/delete`, JSON.stringify(body), { ...valid, "Content-Type": "application/json" });
  const refused = async (answer: ReturnType<typeof ask>) => {
    const { status, code } = await answer;
    return [status, code];
  };
  return { team, images, errors, close, ask, save, remove, refused, names: () => readdirSync(team.imagesFolder).toSorted() };
}

const place = (context: TestContext, changes?: Changes) => opened(context, temporaryFolder(context), changes);

test("a text and a PDF are saved with their names, and open with the type of their bytes", async (context) => {
  const { save, ask, team, names } = await place(context);
  const kinds = [["notes.md", notes, "text/plain", "text/plain; charset=utf-8"], ["<img src=x>.html", Buffer.from("<script>1</script>"), "text/plain", "text/plain; charset=utf-8"], ["paper.pdf", pdf, "application/pdf", "application/pdf"]] as const;
  for (const [index, [name, bytes, type, served]] of kinds.entries()) {
    const id = idOf(index);
    const saved = await save(bytes, name, id);
    assert.deepEqual([saved.status, JSON.parse(saved.body.toString())], [200, { id, type, name, bytes: bytes.length }]);
    const answer = await ask("GET", id);
    assert.deepEqual([answer.status, answer.type, answer.body.equals(bytes)], [200, served, true]);
    assert.deepEqual([answer.headers["content-security-policy"], answer.headers["x-content-type-options"]], ["default-src 'none'; sandbox", "nosniff"]);
  }
  assert.deepEqual(names(), kinds.map((_, index) => idOf(index)));
  assert.equal(statSync(`${team.imagesFolder}/${one}`).mode & 0o777, 0o600);
});

test("the content decides what is accepted, and each refusal has its own reason", () => {
  assert.deepEqual([notes, pdf, Buffer.from("\t\u001B[1mlog\r\n"), Buffer.from("GIF89a is a format.\n")].map(kindOf), ["file", "file", "file", "file"]);
  assert.equal(kindOf(Buffer.alloc(0)), "empty");
  assert.equal(kindOf(png(6, 4)), "isImage");
  assert.equal(kindOf(png(6, 4).subarray(0, 20)), "isImage");
  for (const other of [Buffer.from("ação", "latin1"), Buffer.from("\uFEFFnotes", "utf16le")]) assert.equal(kindOf(other), "otherEncoding");
  for (const binary of [Buffer.from([0xcf, 0xfa, 0xed, 0xfe, 7, 0, 0, 1]), Buffer.from("PK\u0003\u0004\0\0"), Buffer.from([0x1f, 0x8b, 8, 8, 200])]) assert.equal(kindOf(binary), "notAccepted");
});

test("a text can have 1 MB and a PDF 10 MB", () => {
  assert.deepEqual([ofLength("a", longestAttachedText), ofLength("a", longestAttachedText + 1)], ["file", "tooLarge"]);
  assert.deepEqual([ofLength("%PDF-", longestAttachedPdf), ofLength("%PDF-", longestAttachedPdf + 1)], ["file", "tooLarge"]);
});

test("a name is only shown: it has no path, no hidden character and at most 120 characters", () => {
  const cases = [["notes.md", "notes.md"], ["../../.ssh/notes.md", "notes.md"], ["C:\\notes\\a.txt", "a.txt"], ["a\u0000\n\u202Egpj.md", "agpj.md"], ["<img src=x>.md", "<img src=x>.md"], [" ção.md ", "ção.md"], ["..", null], ["a/", null], ["\u202E", null], ["\u200B", null], ["\u200D", null], ["\u3164", null], ["a\u{E0041}\u00AD.md", "a.md"], ["👩\u200D💻.md", "👩\u200D💻.md"], ["", null]] as const;
  for (const [given, name] of cases) assert.equal(fileNameOf(given), name, JSON.stringify(given));
  const long = fileNameOf(`${"😀".repeat(200)}.md`) ?? "";
  assert.deepEqual([Array.from(long).length, long.endsWith("😀….md"), long.isWellFormed()], [120, true, true]);
  assert.equal(Array.from(fileNameOf(`a.${"b".repeat(200)}`) ?? "").length, 120);
});

test("the ending of the copy comes from a closed list", () => {
  const cases = [["a.md", "md"], ["a.PY", "py"], ["a.exe", "txt"], ["Makefile", "txt"], ["a.pdf", "txt"], ["a.md/..", "txt"], [".sh", "sh"]] as const;
  for (const [name, ending] of cases) assert.equal(endingOfFile("text/plain", name), ending, name);
  assert.equal(endingOfFile("application/pdf", "a.md"), "pdf");
});

test("what is refused leaves nothing", async (context) => {
  const { save, ask, refused, names } = await place(context);
  assert.deepEqual(await refused(save(Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0]), "notes.md")), [415, "attached_file_kind"]);
  assert.deepEqual(await refused(save(Buffer.alloc(0))), [415, "attached_file_empty"]);
  assert.deepEqual(await refused(save(Buffer.from([0xe7, 0x61]))), [415, "attached_file_encoding"]);
  assert.deepEqual(await refused(save(png(6, 4))), [415, "attached_file_is_image"]);
  assert.deepEqual(await refused(save(Buffer.alloc(longestAttachedText + 1, "a"))), [413, "attached_file_too_large"]);
  assert.deepEqual(await refused(ask("POST", `${one}?name=a.pdf`, "", { ...valid, "Content-Length": String(longestAttachedPdf + 1) })), [413, "attached_file_too_large"]);
  assert.deepEqual(await refused(save(notes, "..")), [400, "invalid_file_name"]);
  assert.deepEqual(await refused(ask("POST", one, notes)), [400, "invalid_file_name"]);
  assert.deepEqual(await refused(ask("POST", "..%2Fa?name=a.md", notes)), [400, "invalid_file_id"]);
  assert.deepEqual(await refused(ask("GET", "a")), [400, "invalid_file_id"]);
  const { Authorization: _, ...withoutToken } = valid;
  assert.deepEqual(await refused(ask("POST", `${one}?name=a.md`, notes, withoutToken)), [401, "token_refused"]);
  assert.deepEqual(names(), []);
});

test("a repeated request gives the same file, and another content or name never takes its place", async (context) => {
  const { save, refused, names, errors, ask } = await place(context);
  for (const { status } of await Promise.all([save(notes), save(notes), save(notes)])) assert.equal(status, 200);
  assert.deepEqual(await refused(save(Buffer.from("other"))), [409, "file_id_in_use"]);
  assert.deepEqual(await refused(save(notes, "other.md")), [409, "file_id_in_use"]);
  assert.deepEqual(await refused(ask("POST", `/api/team/images/${one}`, png(6, 4))), [409, "image_id_in_use"]);
  assert.equal((await save(notes, "notes.md", idOf(2))).status, 200, "two files can have the same name");
  assert.deepEqual([names(), errors], [[one, idOf(2)], []]);
});

test("a file isn't an image, and an image isn't a file", async (context) => {
  const { save, ask, refused, team } = await place(context);
  await save(notes);
  await ask("POST", `/api/team/images/${idOf(2)}`, png(6, 4));
  assert.deepEqual(await refused(ask("GET", `/api/team/images/${one}`)), [404, "image_not_found"]);
  assert.deepEqual(await refused(ask("GET", idOf(2))), [404, "attached_file_not_found"]);
  writeIn(join(team.imagesFolder, "../../team.db"), "insert into project (id, name, card_prefix) values (1, 'one', 'ONE'); insert into bot (project, name, agent, folder, created_ms) values (1, 'ant', 'claude', '/a', 1)");
  const sent = team.queue.saveUserMessage({ project: 1, to: [1], text: "look", request: idOf(9), images: [one], seenBy: ["claude"] }, 5);
  assert.deepEqual(sent, { kind: "imageRefused", because: "notFound" }, "a message takes no file as an image");
});

test("a file is deleted, also from the folders of the bots, unless a message has it and only a draft lost it", async (context) => {
  const root = temporaryFolder(context);
  const { save, remove, refused, names, ask, team } = await opened(context, root);
  for (const id of [one, idOf(2)]) await save(notes, "notes.md", id);
  writeIn(`${root}/team/team.db`, `insert into project (id, name, card_prefix) values (1, 'one', 'ONE'); insert into message (id, project, author, text, created_ms) values (1, 1, 'user', 'look', 1); insert into message_image (message, position, image) values (1, 1, '${one}')`);
  const own = join(team.botImagesFolder, "3");
  mkdirSync(own);
  for (const name of [`${one}.md`, `${one}.md.part`, `${idOf(2)}.md`, "of-the-bot.md"]) writeFileSync(join(own, name), "a");
  assert.deepEqual(await refused(remove(one, { onlyUnsent: "true" })), [400, "invalid_body"]);
  assert.deepEqual(await refused(remove(one, { onlyUnsent: true })), [409, "attached_file_in_message"]);
  assert.equal((await remove(idOf(2), { onlyUnsent: true })).status, 204);
  assert.deepEqual([names(), readdirSync(own).toSorted()], [[one], [`${one}.md`, `${one}.md.part`, "of-the-bot.md"].toSorted()]);
  for (const _ of [1, 2]) assert.equal((await remove()).status, 204);
  assert.deepEqual([names(), readdirSync(own)], [[], ["of-the-bot.md"]]);
  assert.deepEqual(await refused(ask("GET", one)), [410, "attached_file_deleted"]);
  assert.deepEqual(await refused(save(notes)), [410, "attached_file_deleted"]);
  assert.deepEqual(await refused(remove(idOf(3))), [404, "attached_file_not_found"]);
});

test("a file that isn't there, or that changed, says so", async (context) => {
  const { save, ask, refused, team } = await place(context);
  await save(notes);
  writeFileSync(`${team.imagesFolder}/${one}`, pdf);
  assert.deepEqual(await refused(ask("GET", one)), [503, "attached_file_unreadable"]);
  rmSync(`${team.imagesFolder}/${one}`);
  assert.deepEqual(await refused(ask("GET", one)), [404, "attached_file_not_here"]);
  assert.equal((await save(notes)).status, 200);
  assert.equal((await ask("GET", one)).status, 200);
});

test("after a stop in the middle, a start finishes the file that has a line and removes the rest", async (context) => {
  const root = temporaryFolder(context);
  const stopped = await opened(context, root, { files: () => ({ finish: async () => Promise.reject(new Error("made up")) }) });
  assert.deepEqual(await stopped.refused(stopped.save(notes)), [503, "attached_file_not_saved"]);
  writeFileSync(`${stopped.team.imagesFolder}/${idOf(2)}.part`, notes);
  await stopped.close();
  const { names, ask } = await opened(context, root);
  assert.deepEqual(names(), [one]);
  assert.equal((await ask("GET", one)).body.equals(notes), true);
});

test("a file whose line couldn't be saved leaves nothing", async (context) => {
  const { save, refused, names } = await place(context, { store: () => ({ add: () => assert.fail("made up") }) });
  assert.deepEqual(await refused(save(notes)), [503, "attached_file_not_saved"]);
  assert.deepEqual(names(), []);
});

test("the files of a bot are counted beside its images, and leave with it", async (context) => {
  const root = temporaryFolder(context);
  const { save, ask, images, team } = await opened(context, root);
  await save(notes);
  await ask("POST", `/api/team/images/${idOf(2)}`, png(6, 4));
  writeIn(`${root}/team/team.db`, `insert into project (id, name, card_prefix) values (1, 'one', 'ONE'); insert into bot (project, name, agent, folder, created_ms) values (1, 'ant', 'claude', '/a', 1); insert into message (id, project, author, text, created_ms) values (1, 1, 'user', 'look', 1); insert into message_image (message, position, image) values (1, 1, '${one}'), (1, 2, '${idOf(2)}'); insert into delivery (message, project, bot) values (1, 1, 1)`);
  assert.deepEqual(images.spaceOf({ bot: 1 }), { images: 1, bytes: png(6, 4).length, onlyHere: 1, files: { files: 1, bytes: notes.length, onlyHere: 1 } });
  assert.equal(team.store.removeBot(1, 50), "removed");
  await images.clean();
  assert.equal(existsSync(`${team.imagesFolder}/${one}`), false);
  assert.deepEqual(rowsIn(`${root}/team/team.db`, "select deleted_ms from image"), [[50], [50]]);
});

test("the images of an earlier database stay equal, with their messages", () => {
  const database = new DatabaseSync(":memory:");
  const migrations = readMigrations();
  const at = migrations.findIndex(({ sql }) => sql.includes("create table image_or_file"));
  migrations.slice(0, at).forEach((migration) => migrate(database, migration));
  database.exec(`
    insert into project (name, card_prefix) values ('one', 'ONE');
    insert into message (project, author, text, created_ms) values (1, 'user', 'x', 1);
    insert into image (id, type, width, height, bytes, sha256, created_ms, deleted_ms) values ('${one}', 'image/png', 6, 4, 9, '${"a".repeat(64)}', 3, null), ('${idOf(2)}', 'image/webp', 1, 2, 8, '${"b".repeat(64)}', 4, 5);
    insert into message_image (message, position, image) values (1, 1, '${idOf(2)}'), (1, 2, '${one}')`);
  const read = () => ["select id, type, width, height, bytes, sha256, created_ms, deleted_ms from image order by id", "select * from message_image order by position"].map((sql) => database.prepare(sql).all());
  const before = read();
  migrate(database, migrations[at] ?? assert.fail());
  assert.deepEqual(read(), before);
  assert.throws(() => database.exec(`insert into message_image (message, position, image) values (1, 3, '${idOf(3)}')`), /FOREIGN KEY/);
  const add = (type: string, width: string, name: string, ending: string) => () => database.exec(`insert into image (id, type, width, height, bytes, sha256, created_ms, name, ending) values ('${idOf(4)}', '${type}', ${width}, ${width}, 1, '${"c".repeat(64)}', 1, ${name}, ${ending})`);
  for (const wrong of [add("image/png", "null", "'a.md'", "'md'"), add("text/plain", "3", "null", "null"), add("image/png", "3", "'a'", "'md'"), add("text/plain", "null", "'a'", "null"), add("text/plain", "null", "'a'", "'../a'")]) assert.throws(wrong, /CHECK/);
  add("text/plain", "null", "'a.md'", "'md'")();
});
