import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const checks = readFileSync(new URL("../.github/workflows/checks.yml", import.meta.url), "utf8");
const [, jobs = ""] = checks.split(/^jobs:$/m);
const listAt = (name: string) => (new RegExp(`^ +${name}: \\[(.*)\\]$`, "m").exec(jobs)?.[1] ?? assert.fail(`no ${name}`)).split(", ").map((item) => item.replaceAll('"', ""));

test("the last check waits for every other job, and passes only if each one ended with success", () => {
  const names = [...jobs.matchAll(/^ {2}(\w+):$/gm)].map(([, name]) => name);
  assert.deepEqual(listAt("needs"), names.filter((name) => name !== "all"));
  assert.match(jobs, /^ {4}if: always\(\)$/m);
  const [, expected] = /test "\$RESULTS" = "(.*)"/.exec(jobs) ?? [];
  assert.equal(expected, listAt("needs").map(() => "success").join(" "));
});

test("the parts of the tests are the whole suite", () => {
  const parts = listAt("part");
  assert.deepEqual(parts, parts.map((_, index) => `${index + 1}/${parts.length}`));
});
