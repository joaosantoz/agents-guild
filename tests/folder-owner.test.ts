import assert from "node:assert/strict";
import test from "node:test";
import { ownerOf } from "../web/terminals/folder-owner.ts";

const bot = (id: number, folder: string, archivedAtMilliseconds?: number) => ({ id, folder, ...(archivedAtMilliseconds !== undefined && { archivedAtMilliseconds }) });
const bots = [bot(1, "/a/cedar"), bot(2, "/a/maple"), bot(3, "/a/maple2"), bot(4, "/a/maple/inside"), bot(5, "/a/old", 7)];
const owner = (path: string) => ownerOf(path, bots)?.id;

test("a whole path is of the bot with the deepest folder around it, also of an archived one", () => {
  assert.deepEqual(["/a/maple/page.html", "/a/maple2/page.html", "/a/maple/inside/page.html", "/a/old/page.html", "/a/maple"].map(owner), [2, 3, 4, 5, 2]);
  assert.deepEqual(["/a/maple3/page.html", "/b/page.html", "maple/page.html"].map(owner), [undefined, undefined, undefined]);
});
