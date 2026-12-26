import assert from "node:assert/strict";
import test from "node:test";
import type { RunState } from "../contract/work.ts";
import { readRuns, runsIn, runText } from "../web/conversation/run-state.ts";
import type { Shown } from "../web/conversation/text.ts";

const now = new Date(2026, 5, 10, 15, 0).getTime();
const at = new Date(2026, 5, 10, 14, 47).getTime();
const textOf = (work: RunState["work"], endedAtMilliseconds?: number, isPaused = false) => runText({ run: 1, work, ...(endedAtMilliseconds !== undefined && { endedAtMilliseconds }) }, "ORC", now, isPaused);
const started = (run: number, more: object = {}, states: readonly string[] = []) => ({ kind: "started", card: { run, isRemoved: false, ...more }, states }) as unknown as Shown;

test("a small card says how its own start ended, without the result, and nothing when another took its place", () => {
  assert.equal(textOf({ kind: "done", result: "Blue" }, at), "✓ Done · 14:47");
  assert.equal(textOf({ kind: "donePassed", result: "Blue" }, at), "✓ Done · 14:47");
  assert.equal(textOf({ kind: "doneWithoutCheck" }, at), "✓ Done · 14:47");
  assert.equal(textOf({ kind: "waiting", sinceMilliseconds: at, result: "the server" }), "Waiting · since 14:47");
  assert.equal(textOf({ kind: "closedByMove" }, at), null);
  assert.equal(textOf({ kind: "startedAgain" }, at), null);
  assert.equal(textOf({ kind: "cancelled" }, at), null);
});

test("the other states have the words of the Board", () => {
  assert.equal(textOf({ kind: "working", sinceMilliseconds: now - 4 * 60_000 }), "Working · 4 min");
  assert.equal(textOf({ kind: "waitsForCards", missing: [3], toConfirm: [] }), "Waits for ORC-3");
  assert.equal(textOf({ kind: "checkFailed" }), "Check failed");
  assert.equal(textOf({ kind: "interrupted" }, at), "Interrupted");
  assert.equal(textOf({ kind: "working", sinceMilliseconds: at, comesBackAtMilliseconds: now + 60_000 }, undefined, true), "Waits for its reminder");
});

test("only a start that shows its state is asked for, once", () => {
  assert.deepEqual(runsIn([started(1), started(2, { isRemoved: true }), started(3, {}, ["Failed"]), started(4), started(1)]), [1, 4]);
});

test("many runs go in parts of 50, and one part without an answer keeps what the page had", async () => {
  const asked: string[] = [];
  const ask = async (path: string) => {
    asked.push(path);
    const runs = path.split("=")[1]?.split(",").map((run) => ({ run: Number(run), work: { kind: "failed" } }));
    return Response.json({ nowMilliseconds: now, runs });
  };
  const runs = Array.from({ length: 51 }, (_, index) => index + 1);
  assert.equal((await readRuns(ask, 7, runs))?.size, 51);
  assert.deepEqual(asked.map((path) => path.split(",").length), [50, 1]);
  assert.match(asked[1] ?? "", /^\/api\/team\/bots\/7\/runs\?runs=51$/);
  assert.equal(await readRuns(async (path) => (path.endsWith("=51") ? new Response("", { status: 500 }) : ask(path)), 7, runs), null);
  assert.equal(await readRuns(() => Promise.reject(new Error("no connection")), 7, runs), null);
});
