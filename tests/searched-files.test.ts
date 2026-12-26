import assert from "node:assert/strict";
import test from "node:test";
import type { Search } from "../server/adapters/lines/did.ts";
import { filesInResult, filesOfGlob } from "../server/adapters/lines/searched-files.ts";

const content: Search = { path: undefined, glob: undefined, showsContent: true, isNumbered: true, hasContext: false };
const files = (text: string, more: Partial<Search> = {}, isCut = false) => filesInResult(text, isCut, { ...content, ...more });

test("a glob gives each of its parts, without the ones that it leaves out", () => {
  assert.deepEqual(filesOfGlob("{.env,*.key} src/** !.npmrc"), [".env", "*.key", "src/**"]);
  assert.deepEqual([filesOfGlob(undefined), filesOfGlob(7), filesOfGlob("")], [[], [], []]);
});

test("a line with a number gives its file, with every place where the path can end", () => {
  assert.deepEqual(files("src/a.ts:3:KEY\nsrc/b.ts-4-more: 1\n--\n\nsrc/a.ts:9:KEY\r\n"), ["src/a.ts", "src/b.ts"]);
  assert.deepEqual(files("v-1-2/a:b/.env:3:KEY"), ["v", "v-1-2/a:b/.env"]);
  assert.deepEqual(files("data-1-2-KEY", { hasContext: true }), ["data", "data-1"]);
  assert.deepEqual(files("server-1-2.key-3-KEY", { hasContext: true }), ["server", "server-1-2.key"]);
});

test("a line that doesn't say its file is not known, unless the search was in one file", () => {
  assert.equal(files("KEY=x"), "notKnown");
  assert.equal(files("3:KEY"), "notKnown");
  assert.deepEqual(files("3:KEY\n4-more", { path: "a.ts" }), []);
  assert.equal(files("KEY=x", { path: "a.ts" }), "notKnown");
  assert.deepEqual(files("KEY=x", { path: "a.ts", isNumbered: false }), []);
  assert.deepEqual(files("12-notes/.env:3:KEY", { path: "." }), ["12-notes/.env"]);
});

test("without numbers each colon can end the path, and the lines around a match aren't known", () => {
  assert.deepEqual(files("a.ts:b:c", { isNumbered: false }), ["a.ts", "a.ts:b"]);
  assert.equal(files("a.ts:b", { isNumbered: false, hasContext: true }), "notKnown");
});

test("a list of files gives each line, also with a count", () => {
  assert.deepEqual(files("Found 2 files\n[id]/page.ts\n.env:12", { showsContent: false }), ["Found 2 files", "[id]/page.ts", ".env:12", ".env"]);
});

test("the words of the search itself aren't a file, and they don't hide one", () => {
  assert.deepEqual(files("No matches found"), []);
  assert.deepEqual(files("a.ts:1:b\n[Showing results with pagination = limit: 250]"), ["a.ts"]);
  assert.deepEqual(files("[id]/.env:3:list[1]"), ["[id]/.env"]);
});

test("only the last line of a cut result can be a part of a path", () => {
  assert.deepEqual(files("a.ts:1:b\nsrc/lon", {}, true), ["a.ts"]);
  assert.equal(files("a.ts:1:b\nsrc/lon"), "notKnown");
  assert.equal(files("src/lon\na.ts:1:b", {}, true), "notKnown");
});

test("the last line of a cut result is looked at when it has more than a part of a path", () => {
  assert.equal(files(`a.ts:1:b\nconf/list:3:${"h:5432:p,".repeat(60)}`, {}, true), "notKnown");
  assert.equal(files("conf/list-words", { isNumbered: false, hasContext: true }, true), "notKnown");
  assert.equal(files(`conf/list${"-1-b".repeat(51)}`, { hasContext: true }, true), "notKnown");
  assert.equal(files("a.ts:1:b\n3:words", {}, true), "notKnown");
  assert.equal(files("w".repeat(5000), {}, true), "notKnown");
  assert.deepEqual(files("a.ts:1:b\nsrc/b.ts:12", {}, true), ["a.ts"]);
  assert.deepEqual(files("a.ts:1:b\n.env:3:wor", {}, true), ["a.ts", ".env"]);
});

test("a line with too many ends, or too many files, is not known", () => {
  assert.equal(files(`a${":b".repeat(51)}`, { isNumbered: false }), "notKnown");
  assert.equal(files(Array.from({ length: 2001 }, (_, index) => `${index}.ts`).join("\n"), { showsContent: false }), "notKnown");
});
