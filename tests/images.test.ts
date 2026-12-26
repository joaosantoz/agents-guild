import assert from "node:assert/strict";
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import test, { type TestContext } from "node:test";
import { longestImageBytes } from "../contract/images.ts";
import type { ErrorAnswer } from "../contract/requests.ts";
import { createFiles } from "../server/adapters/files/files.ts";
import { createImageFiles } from "../server/adapters/files/images.ts";
import { openTeam } from "../server/adapters/sqlite/team.ts";
import type { ImageFiles, ImageStore } from "../server/core/ports/images.ts";
import { createImages } from "../server/core/team/images.ts";
import { deliveryRules } from "../server/core/team/queue.ts";
import { imageRoutes } from "../server/http/images.ts";
import { readBytes } from "../server/http/body.ts";
import { startServer } from "../server/http/server.ts";
import { gif, jpeg, png, webp } from "./pictures.ts";
import { rowsIn, temporaryFolder, writeIn } from "./team-folders.ts";
import { accessOf } from "./access-of.ts";

const token = "made-up";
const origin = "http://127.0.0.1:4317";
const idOf = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, "0")}`;
const one = idOf(1);
const valid = { Host: "127.0.0.1:4317", Authorization: `Bearer ${token}`, Origin: origin, "Content-Type": "application/octet-stream" };

type Changes = { readonly files?: (files: ImageFiles) => Partial<ImageFiles>; readonly store?: (store: ImageStore) => Partial<ImageStore> };

async function opened(context: TestContext, root: string, { files: changeFiles = () => ({}), store: changeStore = () => ({}) }: Changes = {}) {
  const team = await openTeam({ rules: deliveryRules, folder: `${root}/team`, now: Date.now });
  const errors: unknown[] = [];
  const files = createImageFiles({ folder: team.imagesFolder, ofBots: team.botImagesFolder, files: createFiles(), longest: longestImageBytes });
  const images = createImages({ store: { ...team.images, ...changeStore(team.images) }, files: { ...files, ...changeFiles(files) }, now: () => 7, onError: (error) => void errors.push(error) });
  await images.start();
  const server = await startServer({ port: 0, access: accessOf(origin, token), page: new Map(), routes: imageRoutes(images), sockets: [], log: () => undefined });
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
    request({ port: server.port, host: "127.0.0.1", method, path: path.startsWith("/") ? path : `/api/team/images/${path}`, headers }, async (response) => {
      const answer = Buffer.concat(await response.toArray());
      const status = response.statusCode ?? 0;
      resolve({ status, type: String(response.headers["content-type"]), headers: response.headers, body: answer, code: status >= 400 ? (JSON.parse(answer.toString()) as ErrorAnswer).error.code : null });
    }).on("error", reject).end(body);
    return promise;
  };
  const save = (bytes: Uint8Array, id = one) => ask("POST", id, bytes);
  const remove = (id = one, body: unknown = {}) => ask("POST", `${id}/delete`, JSON.stringify(body), { ...valid, "Content-Type": "application/json" });
  const refused = async (answer: ReturnType<typeof ask>) => {
    const { status, code } = await answer;
    return [status, code];
  };
  return { folder: team.imagesFolder, images, errors, close, ask, save, remove, refused, names: () => readdirSync(team.imagesFolder).toSorted() };
}

const place = (context: TestContext, changes?: Changes) => opened(context, temporaryFolder(context), changes);

test("the four kinds of image are saved, and open with the type of their bytes and the size that the user sees", async (context) => {
  const { save, ask, folder, names } = await place(context);
  const kinds = [["image/png", png(6, 4), 6, 4], ["image/jpeg", jpeg(6, 4, 6), 4, 6], ["image/gif", gif(6, 4, { width: 6, height: 4 }), 6, 4], ["image/webp", webp.lossy(6, 4), 6, 4]] as const;
  for (const [index, [type, bytes, width, height]] of kinds.entries()) {
    const id = idOf(index);
    const saved = await save(bytes, id);
    assert.deepEqual([saved.status, JSON.parse(saved.body.toString())], [200, { id, type, width, height, bytes: bytes.length }]);
    const answer = await ask("GET", id);
    assert.deepEqual([answer.status, answer.type, answer.body.equals(bytes), answer.headers["picture-width"], answer.headers["picture-height"]], [200, type, true, String(width), String(height)]);
    assert.equal(answer.headers["content-security-policy"], "default-src 'none'; sandbox");
  }
  assert.deepEqual(names(), kinds.map((_, index) => idOf(index)));
  assert.deepEqual([statSync(folder).mode & 0o777, statSync(`${folder}/${one}`).mode & 0o777], [0o700, 0o600]);
});

test("what isn't a whole image of these kinds is refused, and leaves nothing", async (context) => {
  const { save, refused, names } = await place(context);
  assert.deepEqual(await refused(save(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"))), [415, "not_an_image"]);
  assert.deepEqual(await refused(save(Buffer.alloc(0))), [415, "not_an_image"]);
  assert.deepEqual(await refused(save(png(6, 4).subarray(0, 20))), [415, "image_damaged"]);
  assert.deepEqual(await refused(save(png(10_000, 5001))), [413, "image_too_many_points"]);
  assert.equal((await save(png(10_000, 5000))).status, 200);
  assert.deepEqual(names(), [one]);
});

test("an image can have 10 MB, and a longer body stops before its end", async (context) => {
  const { save, ask, refused, names } = await place(context);
  const start = png(6, 4);
  const largest = Buffer.concat([start, Buffer.alloc(longestImageBytes - start.length)]);
  assert.equal((await save(largest)).status, 200);
  assert.equal((await ask("GET", one)).body.length, longestImageBytes);
  // The body says its length and never comes: the answer doesn't wait for it.
  const never = { ...valid, "Content-Length": String(longestImageBytes + 1) };
  assert.deepEqual(await refused(ask("POST", idOf(2), "", never)), [413, "image_too_large"]);
  assert.deepEqual(names(), [one]);
});

test("a body without its length is counted while it arrives", async (context) => {
  const { save, names } = await place(context);
  assert.equal((await save(png(6, 4))).status, 200);
  let read = 0;
  const chunks = async function* () {
    while (read < 50) {
      read += 1;
      yield Buffer.alloc(1000);
    }
  };
  const tooLarge = { status: 413 };
  const long = Object.assign(chunks(), { headers: { "content-type": "application/octet-stream" } }) as unknown as Parameters<typeof readBytes>[0];
  const result = await readBytes(long, { longest: 5000, tooLarge });
  assert.equal("refusal" in result && result.refusal, tooLarge);
  assert.equal(read, 6);
  assert.deepEqual(names(), [one]);
});

test("nothing is saved, opened or deleted without the token, and nothing is written for another origin or type", async (context) => {
  const { save, ask, refused, names } = await place(context);
  assert.equal((await save(png(6, 4))).status, 200);
  const { Authorization: _, ...withoutToken } = valid;
  for (const [method, path] of [["GET", one], ["POST", idOf(2)], ["POST", `${one}/delete`]] as const) assert.deepEqual(await refused(ask(method, path, method === "GET" ? "" : png(6, 4), withoutToken)), [401, "token_refused"]);
  assert.deepEqual(await refused(ask("POST", idOf(2), png(6, 4), { ...valid, Origin: "https://evil.example.com" })), [403, "origin_refused"]);
  for (const type of ["image/png", "text/plain", "application/json"]) assert.deepEqual(await refused(ask("POST", idOf(2), png(6, 4), { ...valid, "Content-Type": type })), [415, "wrong_type"]);
  assert.deepEqual(names(), [one]);
});

test("an identifier that could be another path is refused", async (context) => {
  const { ask, refused } = await place(context);
  for (const id of ["..%2F..%2Fteam.db", "1", `${one}.part`, one.replace("4", "g")]) {
    assert.deepEqual(await refused(ask("GET", id)), [400, "invalid_image_id"]);
    assert.deepEqual(await refused(ask("POST", id, png(6, 4))), [400, "invalid_image_id"]);
  }
});

test("a repeated request gives the same image, also at the same time, and another image never takes its place", async (context) => {
  const { save, ask, refused, names, errors } = await place(context);
  const answers = await Promise.all([save(png(6, 4)), save(png(6, 4)), save(png(6, 4))]);
  assert.deepEqual(answers.map(({ status, body }) => [status, JSON.parse(body.toString()).id]), [[200, one], [200, one], [200, one]]);
  assert.deepEqual(await refused(save(png(8, 8))), [409, "image_id_in_use"]);
  assert.equal((await ask("GET", one)).body.equals(png(6, 4)), true);
  assert.deepEqual([names(), errors], [[one], []]);
});

test("a deleted image loses its file, keeps its line, says that it was deleted and doesn't come back", async (context) => {
  const root = temporaryFolder(context);
  const { save, remove, ask, refused, names, close } = await opened(context, root);
  await save(png(6, 4));
  assert.deepEqual(await refused(remove(idOf(2))), [404, "image_not_found"]);
  assert.equal((await remove()).status, 204);
  assert.equal((await remove()).status, 204);
  assert.deepEqual(names(), []);
  assert.deepEqual(await refused(ask("GET", one)), [410, "image_deleted"]);
  assert.deepEqual(await refused(save(png(6, 4))), [410, "image_deleted"]);
  assert.deepEqual(await refused(ask("GET", idOf(2))), [404, "image_not_found"]);
  await close();
  assert.deepEqual(rowsIn(`${root}/team/team.db`, "select id, deleted_ms from image"), [[one, 7]]);
});

test("an image that leaves a draft is deleted only if no message has it, and a wrong field deletes nothing", async (context) => {
  const root = temporaryFolder(context);
  const { save, remove, refused, names } = await opened(context, root);
  for (const id of [one, idOf(2)]) await save(png(6, 4), id);
  writeIn(`${root}/team/team.db`, `insert into project (id, name, card_prefix) values (1, 'one', 'ONE'); insert into message (id, project, author, text, created_ms) values (1, 1, 'user', 'look', 1); insert into message_image (message, position, image) values (1, 1, '${one}')`);
  for (const onlyUnsent of ["true", 1, null]) assert.deepEqual(await refused(remove(one, { onlyUnsent })), [400, "invalid_body"]);
  assert.deepEqual(await refused(remove(one, { onlyUnsent: true })), [409, "image_in_message"]);
  assert.deepEqual(await refused(remove(idOf(3), { onlyUnsent: true })), [404, "image_not_found"]);
  assert.deepEqual(names(), [one, idOf(2)]);
  for (const _ of [1, 2]) assert.equal((await remove(idOf(2), { onlyUnsent: true })).status, 204);
  assert.deepEqual(names(), [one]);
  assert.equal((await remove(one, { onlyUnsent: false })).status, 204);
  assert.deepEqual(names(), []);
});

test("an image whose file isn't there says so, and the same bytes put it back", async (context) => {
  const { save, ask, refused, folder } = await place(context);
  await save(png(6, 4));
  rmSync(`${folder}/${one}`);
  assert.deepEqual(await refused(ask("GET", one)), [404, "image_not_here"]);
  assert.equal((await save(png(6, 4))).status, 200);
  assert.equal((await ask("GET", one)).status, 200);
});

test("a file that can't be read or that changed is told apart from one that isn't there", async (context) => {
  const { save, ask, refused, folder } = await place(context);
  await save(png(6, 4));
  chmodSync(`${folder}/${one}`, 0);
  assert.deepEqual(await refused(ask("GET", one)), [503, "image_unreadable"]);
  chmodSync(`${folder}/${one}`, 0o600);
  writeFileSync(`${folder}/${one}`, "a text");
  assert.deepEqual(await refused(ask("GET", one)), [503, "image_unreadable"]);
});

test("an image that couldn't be written or registered isn't saved, and leaves no file", async (context) => {
  const problem = new Error("made up");
  const fails = () => {
    throw problem;
  };
  for (const changes of [{ files: () => ({ writeUnfinished: async () => fails() }) }, { store: () => ({ add: fails }) }]) {
    const { save, ask, refused, names, errors } = await place(context, changes);
    assert.deepEqual(await refused(save(png(6, 4))), [503, "image_not_saved"]);
    assert.deepEqual(await refused(ask("GET", one)), [404, "image_not_found"]);
    assert.deepEqual([names(), errors], [[], [problem]]);
  }
});

test("a file that couldn't be deleted is told, and goes at the next try or the next start", async (context) => {
  const root = temporaryFolder(context);
  const first = await opened(context, root, { files: () => ({ remove: async () => Promise.reject(new Error("made up")) }) });
  await first.save(png(6, 4));
  assert.deepEqual(await first.refused(first.remove()), [503, "image_not_deleted"]);
  assert.deepEqual(first.names(), [one]);
  await first.close();
  assert.deepEqual((await opened(context, root)).names(), []);
});

test("after a stop in the middle, a start finishes what has a line and removes the rest", async (context) => {
  const root = temporaryFolder(context);
  const stopped = await opened(context, root, { files: () => ({ finish: async () => Promise.reject(new Error("made up")) }) });
  assert.deepEqual(await stopped.refused(stopped.save(png(6, 4))), [503, "image_not_saved"]);
  await stopped.save(png(8, 8), idOf(2));
  await stopped.save(png(9, 9), idOf(4));
  assert.equal((await stopped.remove(idOf(4))).status, 204);
  assert.deepEqual(stopped.names(), [`${one}.part`, `${idOf(2)}.part`]);
  writeFileSync(`${stopped.folder}/${idOf(2)}.part`, png(8, 8).subarray(0, 40));
  writeFileSync(`${stopped.folder}/${idOf(3)}.part`, png(6, 4));
  writeFileSync(`${stopped.folder}/other.part`, "of the user");
  await stopped.close();
  const { names, ask, refused, save } = await opened(context, root);
  assert.deepEqual(names(), [one, "other.part"]);
  assert.equal((await ask("GET", one)).body.equals(png(6, 4)), true);
  assert.deepEqual(await refused(ask("GET", idOf(2))), [404, "image_not_here"]);
  assert.equal((await save(png(8, 8), idOf(2))).status, 200);
});

test("a start deletes no finished image, also one that an older copy of the database doesn't know", async (context) => {
  const root = temporaryFolder(context);
  const { save, close, folder } = await opened(context, root);
  await save(png(6, 4));
  await save(png(8, 8), idOf(2));
  await close();
  writeIn(`${root}/team/team.db`, `delete from image where id = '${idOf(2)}'`);
  const { names, close: closeAgain } = await opened(context, root);
  assert.deepEqual(names(), [one, idOf(2)]);
  await closeAgain();
  assert.equal(readFileSync(`${folder}/${idOf(2)}`).equals(png(8, 8)), true);
  assert.equal(existsSync(`${root}/team/images/saved`), true);
});

test("the page asks how much space the images of a bot or a room take", async (context) => {
  const spaces = new Map([[JSON.stringify({ bot: 3 }), { images: 2, bytes: 30, onlyHere: 1, files: { files: 1, bytes: 5, onlyHere: 1 } }], [JSON.stringify({ room: 4 }), { images: 1, bytes: 10, onlyHere: 0, files: { files: 0, bytes: 0, onlyHere: 0 } }]]);
  const { ask } = await place(context, { store: () => ({ spaceOf: (owner) => spaces.get(JSON.stringify(owner)) ?? assert.fail(JSON.stringify(owner)) }) });
  const get = async (path: string) => JSON.parse((await ask("GET", path)).body.toString());
  assert.deepEqual([await get("/api/team/bots/3/images"), await get("/api/rooms/4/images")], [...spaces.values()]);
  assert.equal((await ask("GET", "/api/rooms/x/images")).status, 404);
  assert.equal((await ask("GET", "/api/rooms/4/images", "", { ...valid, Authorization: "" })).status, 401);
});
