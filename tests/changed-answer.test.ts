import assert from "node:assert/strict";
import test from "node:test";
import { answerOf, cut, type Part, problemsOf, type Tests, worstOf } from "../scripts/changed/answer.ts";
import { placeOf } from "../scripts/changed/tests.ts";

const part = (name: string, code = 0, problems: readonly string[] = []): Part => ({ name, code, problems });
const tests: Tests = { ...part("tests"), files: 2, passed: 12, failed: 0, skipped: 1, real: 3 };
const all = { leftToGitHub: 0, unreached: [] };

test("when everything passes, the answer has at most 5 lines, with every number", () => {
  const unreached = ["server/a.ts", "server/b.ts", "server/c.ts", "server/d.ts"];
  assert.deepEqual(answerOf([part("types"), part("lint")], tests, { leftToGitHub: 20, unreached }, "whole.txt").split("\n"), [
    "passed: types, lint, tests",
    "12 tests passed, 0 failed, 1 skipped, in 2 files. 3 real tests left out.",
    "20 more test files left to GitHub.",
    "No test imports server/a.ts, server/b.ts, server/c.ts and 1 more file.",
    "Whole output: whole.txt",
  ]);
  assert.equal(answerOf([part("types")], tests, all, "whole.txt").split("\n").length, 3);
});

test("a change that needs no test says it below the numbers of the rules", () => {
  assert.match(answerOf([part("types")], tests, { ...all, hasNoTestToRun: true }, "whole.txt"), /^passed: types, tests\n12 tests passed[^\n]+\nNo test of tests\/ was chosen for this change\./);
});

test("the failures of every part appear, and a list that was cut says how many are missing", () => {
  const types = part("types", 2, Array.from({ length: 12 }, (_, index) => `server/${index}.ts(1,1): error`));
  const answer = answerOf([types, part("lint", 1, ["web/a.ts:1:2: wrong"])], tests, all, "whole.txt");
  assert.match(answer, /^failed: types, lint\n/);
  assert.match(answer, /types: server\/9\.ts/);
  assert.doesNotMatch(answer, /server\/10\.ts/);
  assert.match(answer, /types: 2 more failures in the whole output/);
  assert.match(answer, /lint: web\/a\.ts:1:2: wrong/);
});

test("a long message says that it was cut", () => {
  assert.equal(cut("x".repeat(800)), "x".repeat(800));
  assert.equal(cut("x".repeat(802)), `${"x".repeat(800)}\n[cut: 2 more characters in the whole output]`);
});

test("each problem keeps the lines that explain it", () => {
  const output = "a.ts(1,2): error TS1: one\n  because\n    of this\nb.ts(3,4): error TS2: two\n\nFound 2 errors\n";
  assert.deepEqual(problemsOf(output, /\): error /), ["a.ts(1,2): error TS1: one\n  because\n    of this", "b.ts(3,4): error TS2: two"]);
});

test("the place of a failure is the line in the file of the test, or the line of the test itself", () => {
  const stack = "Error: x\n    at check (file:///code/server/a.ts:9:1)\n    at TestContext.<anonymous> (file:///code/tests/a.test.ts:4:26)";
  assert.equal(placeOf("/code/", "/code/tests/a.test.ts", 3, stack), "tests/a.test.ts:4");
  assert.equal(placeOf("/code/", "/code/tests/a.test.ts", 3, ""), "tests/a.test.ts:3");
});

test("the code is the one of the worst part", () => {
  assert.equal(worstOf([part("types", 2), part("lint", 1), tests]), 2);
  assert.equal(worstOf([part("types"), tests]), 0);
});
