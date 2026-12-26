import assert from "node:assert/strict";
import test from "node:test";
import { removedImagesText, spaceOf, spaceText, stayText } from "../web/images/space.ts";

const shownText = (images: number, bytes: number) => spaceText({ images, bytes, onlyHere: 0 });
const removedText = (kind: "bot" | "room", images: number, onlyHere: number) => removedImagesText({ images, bytes: 1, onlyHere }, kind);

test("the space of the images is asked for the bot or the room, and a lost answer isn't zero", async () => {
  const asked: string[] = [];
  const space = { images: 2, bytes: 10, onlyHere: 1 };
  const ask = async (path: string) => {
    asked.push(path);
    return Response.json(space);
  };
  assert.deepEqual(await spaceOf(ask, { kind: "bot", id: 4 }), space);
  await spaceOf(ask, { kind: "room", id: 4 });
  assert.deepEqual(asked, ["/api/team/bots/4/images", "/api/rooms/4/images"]);
  assert.equal(await spaceOf(async () => Response.json({}, { status: 500 }), { kind: "bot", id: 4 }), null);
  assert.equal(await spaceOf(() => Promise.reject(new Error("lost")), { kind: "bot", id: 4 }), null);
});

test("the profile says how many images there are and their size", () => {
  assert.deepEqual([shownText(1, 20), shownText(3, 200 * 1024), shownText(12, 8.4 * 1024 * 1024)], ["1 image, 1 KB", "3 images, 200 KB", "12 images, 8.4 MB"]);
});

test("only one image has its own words", () => {
  assert.equal(stayText(1, "maple"), "It stays on this computer until you delete it, or remove maple. The daily copy doesn't have it.");
  assert.equal(stayText(2, "the room"), "They stay on this computer until you delete them, or remove the room. The daily copy doesn't have them.");
});

test("the question before removing says how many images are deleted, why others stay, and when it isn't known", () => {
  const cases = [[12, 12], [1, 1], [12, 3], [12, 1], [12, 11], [12, 0], [0, 0]] as const;
  assert.deepEqual(cases.map(([images, onlyHere]) => removedText("bot", images, onlyHere)), [
    " Its 12 images are deleted too.",
    " Its image is deleted too.",
    " 3 of its 12 images are deleted too. The others are also in another place, and stay.",
    " 1 of its 12 images is deleted too. The others are also in another place, and stay.",
    " 11 of its 12 images are deleted too. The other one is also in another place, and stays.",
    "",
    "",
  ]);
  assert.deepEqual(cases.slice(0, 3).map(([images, onlyHere]) => removedText("room", images, onlyHere)), [
    " The 12 images of the room are deleted too.",
    " The image of the room is deleted too.",
    " 3 of the 12 images of the room are deleted too. The others are also in another place, and stay.",
  ]);
  assert.equal(removedImagesText(null, "bot"), " It isn't known if it has images. If it does, they are deleted too.");
  assert.equal(removedImagesText(null, "room"), " It isn't known if the room has images. If it does, they are deleted too.");
});
