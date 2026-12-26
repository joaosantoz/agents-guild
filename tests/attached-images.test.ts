import assert from "node:assert/strict";
import test from "node:test";
import { longestImageBytes, type SavedImage } from "../contract/images.ts";
import type { BotView } from "../contract/team.ts";
import { type Attached, createAttached, draftImagesIn, type DraftImage, notAddedText, type SaveImage } from "../web/images/attached.ts";
import { imageRequests } from "../web/images/requests.ts";
import { seeingOf } from "../web/images/seeing.ts";

const saved = (id: string): SavedImage => ({ id, type: "image/png", width: 4, height: 3, bytes: 9 });
const file = (name: string | null, type = "image/png", size = 3) => ({ name, blob: Object.defineProperty(new Blob(["abc"], { type }), "size", { value: size }) });

function world(first: readonly DraftImage[] = [], isConnected = true) {
  const waiting = new Map<string, (answer: Awaited<ReturnType<SaveImage>>) => void>();
  const removed: string[] = [];
  let shown: { images: readonly Attached[]; problem: string } = { images: [], problem: "" };
  let kept = 0;
  let ids = 0;
  const attached = createAttached({
    first,
    newId: () => `i${(ids += 1)}`,
    isConnected: () => isConnected,
    save: (id) => new Promise((resolve) => waiting.set(id, resolve)),
    remove: (id) => removed.push(id),
    show: (images, problem, hasChanged) => {
      shown = { images, problem };
      kept += Number(hasChanged);
    },
  });
  const answer = async (id: string, because?: "damaged" | "noAnswer") => {
    waiting.get(id)?.(because ? { kind: "refused", because } : { kind: "saved", image: saved(id) });
    await new Promise(setImmediate);
  };
  return { ...attached, answer, removed, ids: () => shown.images.map(({ id }) => id), shown: () => shown, kept: () => kept };
}

test("an image is there at once, is kept in the draft only after it was saved, and keeps its order", async () => {
  const { add, answer, ids, shown, kept } = world();
  assert.equal(add([file("a.png"), file("b.png")]), 2);
  assert.deepEqual([ids(), shown().images.map((one) => one.saved), kept()], [["i1", "i2"], [null, null], 0]);
  await answer("i2");
  await answer("i1");
  assert.deepEqual([ids(), shown().images.map((one) => one.saved?.id), kept()], [["i1", "i2"], ["i1", "i2"], 2]);
});

test("the sixth isn't added, and the reason leaves with the next image", async () => {
  const { add, answer, ids, shown, remove } = world();
  assert.equal(add(Array.from({ length: 6 }, (_, index) => file(`${index}.png`))), 5);
  assert.equal(shown().problem, "Only 5 images fit in one message, so the others weren't added.");
  for (const id of ids()) await answer(id);
  remove("i1");
  add([file("next.png")]);
  assert.deepEqual([shown().problem, ids()], ["", ["i2", "i3", "i4", "i5", "i6"]]);
});

test("a file that can't be an image isn't sent, and one that the server refuses leaves with its reason", async () => {
  const { add, answer, ids, shown } = world();
  assert.equal(add([file("seeds.pdf", "application/pdf")]), 0);
  assert.equal(shown().problem, "seeds.pdf wasn't added. An image is a PNG, JPEG, GIF or WebP.");
  assert.equal(add([file("field.png", "image/png", longestImageBytes + 1)]), 0);
  assert.equal(shown().problem, "field.png wasn't added. An image can have up to 10 MB.");
  assert.equal(add([file(null, "")]), 1, "the server looks at one without a type");
  await answer("i1", "damaged");
  assert.deepEqual([ids(), shown().problem], [[], "The image wasn't added. It can't be read as an image."]);
  assert.equal(notAddedText([{ name: "a", because: "type" }, { name: "b", because: "size" }], false), "2 files weren't added. An image is a PNG, JPEG, GIF or WebP of up to 10 MB.");
  const off = world([], false);
  off.add([file("field.png")]);
  assert.equal(off.shown().problem, "field.png wasn't added. There is no connection.");
});

test("one that was taken out is deleted, also when it was still being saved, but never after a message named it", async () => {
  const { add, answer, remove, removed, name, ids } = world([saved("old")]);
  remove("old");
  add([file("a.png"), file("b.png")]);
  remove("i1");
  assert.deepEqual(removed, ["old"]);
  await answer("i1");
  assert.deepEqual(removed, ["old", "i1"]);
  await answer("i2");
  name();
  remove("i2");
  assert.deepEqual([ids(), removed], [[], ["old", "i1"]]);
});

test("what the browser kept is used only when it is whole", () => {
  const good = { ...saved("a"), wasNamed: true };
  assert.deepEqual(draftImagesIn([good, { ...good, id: 3 }, { ...good, type: "text/html" }, { ...good, width: 0 }, null]), [good]);
  for (const broken of [undefined, null, "a", {}]) assert.deepEqual(draftImagesIn(broken), []);
});

const bot = (name: string, images: BotView["images"]) => ({ name, agent: "droid", images });

test("who receives the message says if images enter, wait or go only as text", () => {
  const [juniper, walter, maple] = [bot("Juniper", "agentCannot"), bot("Walter", "agentCannot"), bot("Maple", "seen")];
  assert.deepEqual(seeingOf([maple]), { blocked: null, held: null, note: null });
  assert.equal(seeingOf([juniper]).blocked, "Juniper can't see images, because its agent is droid.");
  assert.equal(seeingOf([juniper, walter]).blocked, "Juniper and Walter can't see images.");
  assert.deepEqual(seeingOf([juniper, maple]), { blocked: null, held: null, note: "Juniper can't see images, and receives only the text." });
  assert.equal(seeingOf([bot("Juniper", "afterOffAndOn"), maple]).held, "Juniper sees images after you turn it off and on.");
  assert.match(seeingOf([bot("Juniper", "folderRefused")]).blocked ?? "", /^Images don't work in this team/);
});

test("an image that leaves a draft is deleted only if no message has it", () => {
  const asked: unknown[] = [];
  const { remove } = imageRequests(async (path, body) => {
    asked.push([path, body]);
    return new Response("{}", { status: 409 });
  });
  remove("one");
  assert.deepEqual(asked, [["/api/team/images/one/delete", { onlyUnsent: true }]]);
});
