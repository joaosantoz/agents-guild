import assert from "node:assert/strict";
import { test } from "node:test";
import { conflictFiles, pullRequestName, turnText } from "../web/board/pull-requests.ts";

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
