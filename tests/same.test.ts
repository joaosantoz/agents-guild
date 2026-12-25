import assert from "node:assert/strict";
import test from "node:test";
import { keepSame, keepSameList, keepSameSet } from "../web/same.ts";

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

test("a list with the same items stays the one of before, also when the server sent them again", () => {
  const before = [{ number: 1, title: "one" }, { number: 2, title: "two" }];
  assert.equal(keepSameList(before, [...before]), before);
  assert.equal(keepSameList(before, structuredClone(before)), before);
});

test("a list is another one when an item changes, moves, comes or leaves", () => {
  const [one, two] = [{ number: 1, title: "one" }, { number: 2, title: "two" }];
  const nexts = [[one, { ...two, title: "new" }], [two, one], [one], [one, two, one], []];
  for (const next of nexts) assert.equal(keepSameList([one, two], next), next);
  assert.deepEqual(keepSameList(undefined, [one]), [one]);
});

test("a set with the same items stays the one of before", () => {
  const before = new Set([1, 2]);
  assert.equal(keepSameSet(before, new Set([2, 1])), before);
  for (const next of [new Set([1, 3]), new Set([1]), new Set([1, 2, 3])]) assert.equal(keepSameSet(before, next), next);
  assert.deepEqual(keepSameSet(undefined, new Set([1])), new Set([1]));
});
