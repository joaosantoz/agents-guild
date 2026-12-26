import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { kinds, problemsOf as problemsWith, type Test } from "../scripts/real-hc/rules.ts";

const problemsOf = (listed: readonly Test[], ran: readonly Test[]) => problemsWith(listed, ran, kinds.hc);
const one: Test = { file: "tests/a.test.ts", name: "real one", result: "passed" };
const two: Test = { file: "tests/b.test.ts", name: "real one", result: "passed" };

test("a skipped test is right only if the list has it with its file, and the list has only tests of the code", () => {
  const kind = { title: "real one", leftOut: [{ file: one.file, name: one.name, reason: "maple" }] };
  assert.deepEqual(problemsWith([one, two], [{ ...one, result: "skipped" }, two], kind), []);
  assert.deepEqual(problemsWith([one, two], [one, { ...two, result: "skipped" }], kind), ["skipped: tests/b.test.ts: real one"]);
  assert.deepEqual(problemsWith([one, two], [two], kind), ["didn't run: tests/a.test.ts: real one"]);
  assert.deepEqual(problemsWith([one, two], [{ ...one, result: "failed" }, two], kind), ["failed: tests/a.test.ts: real one"]);
  assert.deepEqual(problemsWith([two], [two], kind), ["left out, but not in the code: tests/a.test.ts: real one"]);
});

test("the run is right only if every test of the code ran and passed", () => {
  assert.deepEqual(problemsOf([one, two], [two, one]), []);
  assert.deepEqual(problemsOf([one, two], [one]), ["didn't run: tests/b.test.ts: real one"]);
  assert.deepEqual(problemsOf([one, two], [one, { ...two, result: "skipped" }]), ["skipped: tests/b.test.ts: real one"]);
  assert.deepEqual(problemsOf([one, two], [one, { ...two, result: "failed" }]), ["failed: tests/b.test.ts: real one"]);
  assert.deepEqual(problemsOf([one], [one, two]), ["2 tests passed, and the code has 1"]);
  assert.deepEqual(problemsOf([one, { ...two, result: "failed" }], [one]), ["failed: tests/b.test.ts: real one"], "a failure while they are listed");
  assert.deepEqual(problemsOf([], []), ["No test with the real hc was found"]);
});

const workflow = readFileSync(new URL("../.github/workflows/real-hc.yml", import.meta.url), "utf8");

test("the tests with the real programs run only by hand", () => {
  const events = [...workflow.slice(workflow.indexOf("\non:\n") + 5, workflow.indexOf("\npermissions:")).matchAll(/^  (\w+):/gm)].map(([, event]) => event);
  assert.deepEqual(events, ["workflow_dispatch"]);
});
