import assert from "node:assert/strict";
import test from "node:test";
import { keepSame } from "../web/same.ts";

test("a value that says the same stays the one of before, and a different one takes its place", () => {
  const before = new Map([[1, { text: "2 replies", state: null }]]);
  const equal = new Map([[1, { text: "2 replies", state: null }]]);
  const other = new Map([[1, { text: "3 replies", state: null }]]);
  assert.equal(keepSame(before, equal), before);
  assert.equal(keepSame(before, other), other);
  assert.equal(keepSame<typeof before | null>(null, equal), equal);
  assert.equal(keepSame(undefined, equal), equal);
  const prefixes = ["WEB"];
  assert.equal(keepSame(prefixes, ["WEB"]), prefixes);
});
