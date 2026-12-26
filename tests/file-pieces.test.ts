import assert from "node:assert/strict";
import test from "node:test";
import type { ShownFile } from "../contract/attached-files.ts";
import type { ShownImage } from "../contract/images.ts";
import { isOnlyNames, kindText, shortName, sizeText } from "../web/images/piece.ts";
import { piecesOf } from "../web/images/pieces.ts";

const image = (id: string) => ({ id }) as ShownImage;
const file = (id: string, position: number) => ({ id, position }) as ShownFile;
const order = (images: readonly ShownImage[], files: readonly ShownFile[]) => piecesOf({ images, files }).map((piece) => (piece.kind === "file" ? piece.file.id : `${piece.image.id}${piece.index}`));

const widthOf = (letter: number) => (text: string) => Array.from(new Intl.Segmenter().segment(text)).length * letter;

test("a piece says its kind and its size", () => {
  assert.deepEqual([kindText("notes.md", "text/plain"), kindText("page.HTML", "text/plain"), kindText("Makefile", "text/plain"), kindText("a.weird", "text/plain"), kindText("plan", "application/pdf")], ["MD", "HTML", "Text", "Text", "PDF"]);
  assert.deepEqual([sizeText(1), sizeText(12 * 1024), sizeText(2.4 * 1024 * 1024)], ["1 KB", "12 KB", "2.4 MB"]);
});

test("a long name is cut in the middle until it fits, never inside a letter, and keeps its end", () => {
  assert.equal(shortName("notes.md", widthOf(8)), "notes.md");
  const name = `notes of the meeting with everyone ${"w".repeat(80)} final.md`;
  for (const letter of [6, 12]) {
    const short = shortName(name, widthOf(letter));
    assert.match(short, /^notes of.*….*final\.md$/);
    assert.ok(widthOf(letter)(short) <= 324 && widthOf(letter)(short) > 324 - 2 * letter);
  }
  assert.equal(shortName("👩‍🌾".repeat(60), widthOf(8)).replaceAll("👩‍🌾", ""), "…");
});

test("only the names or the paths of the files count as nothing, and any other text wins", () => {
  assert.equal(isOnlyNames("notes.md", ["notes.md"]), true);
  assert.equal(isOnlyNames("/Users/maple/notes.md\rplan.pdf\n", ["notes.md", "plan.pdf"]), true);
  assert.equal(isOnlyNames("file:///home/my%20notes.md", ["my notes.md"]), true);
  const [short, long] = ["caf\u00e9.md", "cafe\u0301.md"];
  assert.equal(isOnlyNames(short, [long]), true);
  assert.equal(isOnlyNames(`file:///home/${encodeURIComponent(long)}`, [short]), true);
  assert.equal(isOnlyNames("notes.md is ready", ["notes.md"]), false);
  assert.equal(isOnlyNames("notes.md\nLook at it", ["notes.md"]), false);
  assert.equal(isOnlyNames("", ["notes.md"]), false);
  assert.equal(isOnlyNames("file:///%E0%A4%A", ["notes.md"]), false);
});

test("the files take their places, and the images the others", () => {
  assert.deepEqual(order([image("a"), image("b")], [file("n", 2)]), ["a0", "n", "b1"]);
  assert.deepEqual(order([], [file("m", 2), file("n", 1)]), ["n", "m"]);
  assert.deepEqual(piecesOf({}), []);
});
