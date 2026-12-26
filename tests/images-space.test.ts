import assert from "node:assert/strict";
import test from "node:test";
import { removedImagesText, spaceOf, spaceText } from "../web/images/space.ts";

const shownText = (images: number, bytes: number) => spaceText({ images, bytes, onlyHere: 0 });
const removedText = (onlyHere: number) => removedImagesText({ images: 20, bytes: 1, onlyHere });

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

test("the question before removing counts only the images that no other place shows, and says when it doesn't know", () => {
  assert.deepEqual([removedText(0), removedText(1), removedText(12)], ["", " Its image is deleted too.", " Its 12 images are deleted too."]);
  assert.match(removedImagesText(null), /isn't known/);
});
