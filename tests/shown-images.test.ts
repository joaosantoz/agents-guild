import assert from "node:assert/strict";
import test from "node:test";
import type { ShownImage } from "../contract/images.ts";
import { sentImageRequests } from "../web/images/requests.ts";
import { createLargeImages, deletionText, type Large, lineOf, type ReadImage, unseenFor } from "../web/images/shown.ts";

const image = (id: string, isDeleted = false): ShownImage => ({ id, type: "image/png", width: 40, height: 30, bytes: 9, isDeleted });
const from = (...images: ShownImage[]) => ({ images, atMilliseconds: 0, whose: "maple", clicked: "one" });
const settled = () => new Promise((done) => { setImmediate(done); });

function world(refusal: string | null = null) {
  const reads: { readonly id: string; readonly answer: (answer: ReadImage<string>) => void }[] = [];
  let large: Large<string> | null = null;
  let deleted: ReadonlySet<string> = new Set();
  const images = createLargeImages<string>({
    read: (id) => new Promise((answer) => { reads.push({ id, answer }); }),
    remove: async () => refusal,
    show: (next) => (large = next),
    showDeleted: (next) => (deleted = next),
  });
  return { ...images, reads, large: () => large as Large<string> | null, deleted: () => [...deleted] };
}

test("Previous and Next pass over a deleted image, and a late answer of another image isn't shown", async () => {
  const [one, gone, three] = [image("one"), image("gone", true), image("three")];
  const { open, turn, nextOf, reads, large } = world();
  open(from(one, gone, three), one);
  assert.equal(nextOf(-1), null);
  turn(1);
  assert.equal(large()?.image.id, "three");
  reads[0]?.answer({ kind: "read", bytes: "one" });
  await settled();
  assert.equal(large()?.answer, null);
  reads[1]?.answer({ kind: "read", bytes: "three" });
  await settled();
  assert.deepEqual(large()?.answer, { kind: "read", bytes: "three" });
  assert.equal(nextOf(1), null);
});

test("an image is deleted only after the question, and the page hears which one", async () => {
  const { open, ask, keep, remove, turn, large, deleted } = world();
  const [one, two] = [image("one"), image("two")];
  open(from(one, two), one);
  assert.equal(await remove(), null);
  ask();
  turn(1);
  assert.equal(large()?.image.id, "one", "the arrows don't change what the question is about");
  keep();
  assert.equal(await remove(), null);
  assert.deepEqual(deleted(), []);
  ask();
  assert.equal(await remove(), "one");
  assert.deepEqual([large(), deleted()], [null, ["one"]]);
  open(from(one, two), two);
  assert.equal(world().nextOf(-1), null);
});

test("a deletion that was refused stays open with its reason, and can be asked again", async () => {
  const { open, ask, remove, large, deleted } = world("It couldn't be deleted.");
  open(from(image("one")), image("one"));
  ask();
  assert.equal(await remove(), null);
  assert.deepEqual(large()?.question, { isSending: false, refusal: "It couldn't be deleted." });
  assert.deepEqual(deleted(), []);
});

test("the server says why an image isn't shown, and the deletion that the user asks for names no draft", async () => {
  assert.deepEqual(["image_deleted", "image_not_here", "image_not_found", "image_unreadable", "other"].map(unseenFor), ["deleted", "notHere", "notHere", "unreadable", "unreadable"]);
  const asked: unknown[] = [];
  const { read, remove } = sentImageRequests(async (path, body) => {
    asked.push([path, body]);
    return body ? new Response(null, { status: 204 }) : Response.json({ error: { code: "image_not_here", message: "" } }, { status: 404 });
  });
  assert.deepEqual(await read("one"), { kind: "notHere" });
  assert.equal(await remove("one"), null);
  assert.deepEqual(asked, [["/api/team/images/one", undefined], ["/api/team/images/one/delete", {}]]);
  const lost = sentImageRequests(() => Promise.reject(new Error("lost")));
  assert.deepEqual(await lost.read("one"), { kind: "unreadable" });
  assert.match((await lost.remove("one")) ?? "", /didn't answer/);
});

test("where only text fits, the images come before the text", () => {
  assert.deepEqual([lineOf({}, "Look"), lineOf({ images: 1 }, ""), lineOf({ images: 3 }, ""), lineOf({ images: 1 }, "Look"), lineOf({ files: 1 }, "", "notes.md"), lineOf({ files: 1 }, "Look"), lineOf({ files: 3 }, ""), lineOf({ images: 1, files: 3 }, "")], ["Look", "Image", "3 images", "Image. Look", "notes.md", "File. Look", "3 files", "4 files and images"]);
  assert.match(deletionText("maple"), /, and maple can't open it anymore\./);
  assert.match(deletionText(null), /, and the bots of this room can't open it anymore\./);
});
