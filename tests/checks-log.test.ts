import assert from "node:assert/strict";
import test from "node:test";
import { endOf, failedStep, failuresOf, linesOf } from "../scripts/checks/log.ts";

const end = "##[error]Process completed with exit code 1.";
const place = "/home/runner/work/code/code";
const logOf = (...lines: readonly string[]) => lines.map((line) => `maple\tUNKNOWN STEP\t2026-01-01T00:00:00.0000000Z ${line}`).join("\n");
const stepOf = (...lines: readonly string[]) => failedStep(linesOf(logOf("##[group]Run npm ci", "added", "##[group]Run npm test", ...lines, end, "##[group]Run actions/upload", "Post job cleanup.")));
const read = (...lines: readonly string[]) => failuresOf(stepOf(...lines));

test("a line of a log loses the job, the time, the folder of GitHub and the control characters", () => {
  assert.deepEqual(linesOf(`${logOf(`\u001b[31mred\u001b[39m ^[[36;1mblue^[[0m \u001b]0;title\u0007${place}/tests/a.ts\u202e\u0008 `)}\n`), ["red blue tests/a.ts", ""]);
  assert.deepEqual(linesOf("maple\tstep\t\uFEFF2026-01-01T00:00:00.0Z first\tsecond"), ["first\tsecond"]);
});

test("only the step that failed is read, not the ones before and after it", () => {
  assert.deepEqual(stepOf("one"), ["one", end]);
  assert.deepEqual(failedStep(["##[group]Run a", "##[error]The job running on x has exceeded the maximum execution time of 5m0s", "after"]).length, 1);
});

test("a unit test that failed gives its place, its name, what was expected and where it stopped", () => {
  const failures = read(
    "✖ early (1ms)", "ℹ fail 5", "", "✖ failing tests:", "",
    "test at tests/a.test.ts:2:24", "✖ inner › fails (it) (1.576583ms)", "  AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:", "  ", "  1 !== 2", "  ",
    `      at TestContext.<anonymous> (file://${place}/tests/a.test.ts:2:57)`, "      at Test.run (node:internal/test_runner/test:1432:25) {", "    actual: 1,", "    expected: 2,", "  }", "",
    "test at tests/a.test.ts:3:1", "✖ own words (2ms)", "  AssertionError [ERR_ASSERTION]: the lists differ",
    "      at strict (node:internal/x:1:2)", `      at help (file://${place}/tests/help.ts:9:1) {`, "    actual: false,", "    expected: true,", "  }", "",
    "test at tests/a.test.ts:4:1", "✖ lists (2ms)", "  AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:", "  + actual - expected", "  ", "    [", "  +   1", "  -   2", "    ]", "  ",
    `      at TestContext.<anonymous> (file://${place}/tests/a.test.ts:4:33) {`, "    actual: [ 1 ],", "    expected: [ 2 ],", "  }", "",
    "test at tests/a.test.ts:5:1", "✖ slow (71ms)", "  'test timed out after 50ms'",
  );
  assert.deepEqual(failures, [
    { where: "tests/a.test.ts:2:24", name: "inner › fails (it)", reason: "AssertionError [ERR_ASSERTION]: Expected values to be strictly equal:\n\n1 !== 2\nat tests/a.test.ts:2:57" },
    { where: "tests/a.test.ts:3:1", name: "own words", reason: "AssertionError [ERR_ASSERTION]: the lists differ\nactual: false,\nexpected: true,\nat tests/help.ts:9:1" },
    { where: "tests/a.test.ts:4:1", name: "lists", reason: "AssertionError [ERR_ASSERTION]: Expected values to be strictly deep-equal:\n+ actual - expected\n\n  [\n+   1\n-   2\n  ]\nat tests/a.test.ts:4:33" },
    { where: "tests/a.test.ts:5:1", name: "slow", reason: "'test timed out after 50ms'" },
  ]);
});

test("a test file that didn't load gives the error that was printed before the list", () => {
  const failures = read(
    "Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'none.ts'", "    at resolve (node:internal/x:1:2)", "Node.js v24.24.0", "✖ tests/b.test.ts (261.3ms)",
    "✖ failing tests:", "", "test at tests/b.test.ts:1:1", "✖ tests/b.test.ts (261.3ms)", "  'test failed'",
  );
  assert.deepEqual(failures, [{ where: "tests/b.test.ts:1:1", name: "tests/b.test.ts", reason: "Error [ERR_MODULE_NOT_FOUND]: Cannot find module 'none.ts'" }]);
});

test("a test of the page that failed gives the same, without the calls and the code around it", () => {
  const failures = read(
    "  1) a.spec.ts:60:1 › group › more cards ─────────", "", "    Error: expect(locator).toHaveCount(expected) failed", "", "    Expected: 90", "    Received: 100", "", "    Call log:", "      - waiting", "",
    "      72 |   await more.click();", "    > 73 |   await expect(cards).toHaveCount(90);", "         |                       ^", `        at ${place}/page-tests/a.spec.ts:73:23`, "", "    Error: and another", "",
    "    Error Context: test-results/a/error-context.md", "",
    "  2) a.spec.ts:80:1 › slow ─────────", "", "    Test timeout of 500ms exceeded.", "", "    Error Context: test-results/b/error-context.md", "",
    "  2 failed", "    a.spec.ts:60:1 › group › more cards ─────", "    a.spec.ts:80:1 › slow ─────", "  131 passed (3.2m)",
  );
  assert.deepEqual(failures, [
    { where: "page-tests/a.spec.ts:60:1", name: "group › more cards", reason: "Error: expect(locator).toHaveCount(expected) failed\n\nExpected: 90\nReceived: 100\nat page-tests/a.spec.ts:73:23: await expect(cards).toHaveCount(90);\nand 1 more in this test" },
    { where: "page-tests/a.spec.ts:80:1", name: "slow", reason: "Test timeout of 500ms exceeded." },
  ]);
});

test("a type error gives its code and all its lines, and one of the page tests has their folder", () => {
  const error = "##[error]web/a.vue(5,25): error TS2307: Cannot find module.";
  assert.deepEqual(read("> tsc --project tsconfig.json", error, "  Because of this.", "", "  not of it"), [{ where: "web/a.vue:5:25", name: "TS2307", reason: "Cannot find module.\n  Because of this." }]);
  assert.deepEqual(read("> node ../node_modules/typescript/bin/tsc --project tsconfig.json", "##[error]a.spec.ts(1,2): error TS1: No.").map(({ where }) => where), ["page-tests/a.spec.ts:1:2"]);
});

test("a lint error is read only from the step of the lint", () => {
  const line = "##[error]server/a.ts:44:10: Function `maple` does nothing";
  assert.deepEqual(read("> oxlint --deny-warnings", line, "Found 0 warnings and 1 error."), [{ where: "server/a.ts:44:10", name: "lint", reason: "Function `maple` does nothing" }]);
  assert.deepEqual(read("> other", line), []);
});

test("a step that nobody can read keeps the start of its error and its last lines", () => {
  const many = Array.from({ length: 30 }, (_, index) => `line ${index}`);
  assert.equal(endOf([...many, end]), many.slice(-12).join("\n"));
  assert.equal(endOf(["before", "✗ Build failed", ...many, "    at build (a.mjs:1:2)", end]), ["✗ Build failed", ...many.slice(0, 5), "...", ...many.slice(-6)].join("\n"));
});
