import assert from "node:assert/strict";
import test from "node:test";
import { pictureSizeOf, type PictureType } from "../server/core/team/picture-size.ts";
import { exif, exifSegment, frame, gif, jpeg, jpegOf, png, segment, webp } from "./pictures.ts";

const sizeOf = (type: PictureType, bytes: Uint8Array) => {
  const size = pictureSizeOf(type, bytes);
  return size && [size.width, size.height];
};

const filler = (count: number) => Array.from({ length: count }, () => segment(0xe2, "a".repeat(65_533)));

// What each case expects was seen in Chromium 156, with small pictures that it could decode.
test("the size is read from the header of the four kinds of picture", () => {
  assert.deepEqual(sizeOf("image/png", png(70_000, 3)), [70_000, 3]);
  assert.deepEqual(sizeOf("image/jpeg", jpeg(600, 401)), [600, 401]);
  assert.deepEqual(sizeOf("image/jpeg", jpegOf(frame(600, 401, 0xc2))), [600, 401]);
  assert.deepEqual(sizeOf("image/gif", gif(600, 401, { width: 2, height: 2 })), [600, 401]);
  assert.deepEqual(sizeOf("image/gif", gif(600, 401, { width: 2, height: 2 }, false)), [600, 401]);
  for (const make of Object.values(webp)) assert.deepEqual(sizeOf("image/webp", make(600, 401)), [600, 401]);
  assert.deepEqual(sizeOf("image/webp", webp.lossless(16_384, 16_383)), [16_384, 16_383]);
  assert.deepEqual(sizeOf("image/webp", webp.extended(70_000, 66_000)), [70_000, 66_000]);
});

test("the size of a turned photo is the one that the user sees", () => {
  for (const orientation of [0, 1, 2, 3, 4, 9]) assert.deepEqual(sizeOf("image/jpeg", jpeg(600, 401, orientation)), [600, 401], String(orientation));
  for (const orientation of [5, 6, 7, 8]) assert.deepEqual(sizeOf("image/jpeg", jpeg(600, 401, orientation)), [401, 600], String(orientation));
  assert.deepEqual(sizeOf("image/jpeg", jpegOf(exifSegment(exif(6, "big")), frame(600, 401))), [401, 600]);
  assert.deepEqual(sizeOf("image/jpeg", jpegOf(frame(600, 401), exifSegment(exif(6)))), [401, 600]);
  assert.deepEqual(sizeOf("image/jpeg", jpegOf(exifSegment(exif(1)), exifSegment(exif(6)), frame(600, 401))), [600, 401]);
  assert.deepEqual(sizeOf("image/jpeg", jpegOf(segment(0xe1, "http://ns.adobe.com/xap/1.0/\0"), exifSegment(exif(6)), frame(600, 401))), [401, 600]);
  assert.deepEqual(sizeOf("image/png", png(600, 401, { before: exif(6) })), [401, 600]);
  assert.deepEqual(sizeOf("image/png", png(600, 401, { after: exif(6) })), [600, 401]);
});

test("a photo with a wrong EXIF keeps its size", () => {
  const whole = exif(6);
  for (const wrong of [Buffer.from(""), Buffer.from("XX*\0"), whole.subarray(0, 12), whole.subarray(0, 24), exif(6, "little", 4)]) assert.deepEqual(sizeOf("image/jpeg", jpegOf(exifSegment(wrong), frame(600, 401))), [600, 401]);
});

test("a GIF is as large as its first frame needs", () => {
  assert.deepEqual(sizeOf("image/gif", gif(1, 1, { width: 60_000, height: 50_000 })), [60_000, 50_000]);
  assert.deepEqual(sizeOf("image/gif", gif(3, 8, { width: 6, height: 4 })), [6, 8]);
  assert.deepEqual(sizeOf("image/gif", gif(6, 4, { left: 4, top: 4, width: 4, height: 2 })), [8, 6]);
});

test("a header that is cut anywhere, wrong or without a size gives none", () => {
  // Up to where each header ends, and not the pixels after it.
  const whole: readonly (readonly [PictureType, Buffer, number])[] = [
    ["image/png", png(6, 4), 41],
    ["image/jpeg", jpeg(6, 4, 6), jpeg(6, 4, 6).indexOf(Buffer.from([0xff, 0xda])) + 2],
    ["image/gif", gif(6, 4, { width: 6, height: 4 }), gif(6, 4, { width: 6, height: 4 }).length - 4],
    ["image/webp", webp.lossy(6, 4), 30],
    ["image/webp", webp.lossless(6, 4), 25],
    ["image/webp", webp.extended(6, 4), 30],
  ];
  for (const [type, bytes, end] of whole) {
    assert.ok(sizeOf(type, bytes.subarray(0, end)), type);
    for (let length = 0; length < end; length += 1) assert.equal(sizeOf(type, bytes.subarray(0, length)), null, `${type}, ${length} of ${end}`);
  }
  const wrong: readonly (readonly [PictureType, Buffer])[] = [
    ["image/png", png(0, 4)],
    ["image/png", Buffer.from(png(6, 4).toString("latin1").replace("IHDR", "IHDX"), "latin1")],
    ["image/jpeg", jpeg(6, 0)],
    ["image/jpeg", jpegOf()],
    ["image/jpeg", jpegOf(Buffer.from([0xff, 0xe0, 0, 0]), frame(6, 4))],
    ["image/jpeg", jpegOf(Buffer.from("no marker"), frame(6, 4))],
    ["image/gif", gif(0, 0, { width: 0, height: 0 })],
    ["image/gif", Buffer.concat([gif(6, 4, { width: 6, height: 4 }).subarray(0, 25), Buffer.from(";".repeat(20))])],
    ["image/webp", webp.lossy(0, 4)],
    ["image/webp", Buffer.from(webp.lossy(6, 4).toString("latin1").replace("\x9d\x01\x2a", "abc"), "latin1")],
    ["image/webp", Buffer.from(webp.lossy(6, 4).toString("latin1").replace("VP8 ", "ALPH"), "latin1")],
  ];
  wrong.forEach(([type, bytes], index) => assert.equal(sizeOf(type, bytes), null, `${type}, ${index}`));
});

test("only the first 1 MB is a header", () => {
  assert.deepEqual(sizeOf("image/jpeg", jpegOf(...filler(15), frame(6, 4))), [6, 4]);
  assert.equal(sizeOf("image/jpeg", jpegOf(...filler(16), frame(6, 4))), null);
});
