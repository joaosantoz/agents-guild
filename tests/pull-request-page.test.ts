import assert from "node:assert/strict";
import { test } from "node:test";
import type { PullRequestChecksView } from "../contract/board.ts";
import { checksLine, conflictFiles, pullRequestName, turnText } from "../web/board/pull-requests.ts";

test("a pull request has its number, the host that isn't GitHub, and a link only for https", () => {
  assert.deepEqual(pullRequestName("https://github.com/example/shop/pull/51"), { text: "PR #51", href: "https://github.com/example/shop/pull/51" });
  assert.equal(pullRequestName("https://git.example.com:8443/shop/-/merge_requests/7").text, "PR #7 on git.example.com:8443");
  assert.equal(pullRequestName("https://github.com/example/shop/compare/one").text, "Pull request");
  assert.deepEqual(pullRequestName("javascript:alert(1)"), { text: "javascript:alert(1)", href: null });
});

const text = (waitsFor: Parameters<typeof turnText>[0]["waitsFor"]) => turnText({ waitsFor }, () => "maple");

test("the turn has the name of who is awaited, when somebody said it", () => {
  assert.deepEqual([text({ step: "review", bot: 1 }), text({ step: "review", bot: null })], ["waits for the review of maple", "waits for a review"]);
  assert.deepEqual([text({ step: "correction", bot: 1 }), text({ step: "correction", bot: null })], ["waits for the correction of maple", "waits for a correction"]);
  assert.equal(text({ step: "merge" }), "approved, waits for the merge");
});

test("a conflict names up to three files, and counts also the ones that the server left out", () => {
  assert.deepEqual(conflictFiles({ files: ["a"], more: 0 }), { count: "1 file", names: "a" });
  assert.deepEqual(conflictFiles({ files: ["a", "b", "c"], more: 0 }), { count: "3 files", names: "a, b, c" });
  assert.deepEqual(conflictFiles({ files: ["a", "b", "c", "d"], more: 6 }), { count: "10 files", names: "a, b, c and 7 more" });
});

const at = new Date(2026, 11, 26, 14, 26).getTime();
type Read = Extract<PullRequestChecksView, { readonly kind: "read" }>;
const line = (changes: Partial<Read>) => checksLine({ kind: "read", state: "passed", failures: [], hasConflict: false, commit: "a", readAtMilliseconds: at, notReadNow: null, ...changes }, at + 60_000);

test("the checks are said only when GitHub was read and has some", () => {
  assert.equal(checksLine({ kind: "notRead", because: "noToken" }, at), null);
  assert.equal(line({ state: "none" }), null);
  assert.equal(line({ state: "none", notReadNow: "noAnswer" }), null);
  assert.deepEqual([line({ state: "running" })?.text, line({})?.text, line({ state: "failed" })?.text], ["Checks running", "Checks passed", "Checks failed"]);
  assert.deepEqual([line({})?.isFailed, line({ state: "failed" })?.isFailed], [false, true]);
});

test("up to three checks that failed have a name, with a link only for https", () => {
  const failures = [{ name: "test", link: "https://github.com/example/shop/runs/1" }, { name: "lint", link: "javascript:alert(1)" }, { name: "types", link: null }, { name: "page", link: null }, { name: "build", link: null }];
  const failed = line({ state: "failed", failures });
  assert.deepEqual([failed?.text, failed?.failures, failed?.more], ["Checks failed: ", [{ name: "test", href: "https://github.com/example/shop/runs/1" }, { name: "lint", href: null }, { name: "types", href: null }], 2]);
  assert.equal(line({ state: "failed", failures: failures.slice(0, 3) })?.more, 0);
  assert.deepEqual(line({ failures })?.failures, []);
});

test("a conflict with the base branch and an old look come after the checks, or the conflict alone", () => {
  assert.deepEqual(line({ hasConflict: true, notReadNow: "noAnswer" })?.notes.map((note) => note.replaceAll("\u00a0", " ")), ["conflicts with its base branch", "read at 14:26"]);
  assert.deepEqual([line({ state: "none", hasConflict: true })?.text, line({ state: "none", hasConflict: true })?.notes], ["", ["Conflicts with its base branch"]]);
});
