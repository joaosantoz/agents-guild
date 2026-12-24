import assert from "node:assert/strict";
import test from "node:test";
import type { ChangesAnswer } from "../contract/changes.ts";
import { rowsOf } from "../web/agents/rows.ts";
import { createChangesReader, viewOfAnswer, type ChangesView } from "../web/tasks/changes.ts";

const textOf = (answer: ChangesAnswer) => {
  const view = viewOfAnswer(answer);
  return view.kind === "message" ? view.text : assert.fail(view.kind);
};

test("each answer without files has its sentence", () => {
  assert.equal(textOf({ kind: "changes", files: [], leftOut: 0 }), "Nothing changed.");
  assert.match(textOf({ kind: "unknownBase" }), /base of this task is unknown/);
  assert.match(textOf({ kind: "noWorktree" }), /worktree of this task isn't there/);
});

test("each file says what happened to it and its lines, and a cut list says how many are missing", () => {
  const view = viewOfAnswer({
    kind: "changes",
    leftOut: 2,
    files: [
      { path: "a", previousPath: null, kind: "modified", lines: { added: 2, removed: 1 } },
      { path: "c", previousPath: "b", kind: "renamed", lines: "binary" },
      { path: "d", previousPath: null, kind: "unverified", lines: "notCounted" },
    ],
  });
  assert.deepEqual(view, {
    kind: "files",
    leftOut: "2 more files aren't listed.",
    files: [
      { path: "a", description: "changed · +2 −1" },
      { path: "b → c", description: "renamed · binary" },
      { path: "d", description: "may have changed, a filter of Git keeps it from being checked · lines not counted" },
    ],
  });
  assert.deepEqual(viewOfAnswer({ kind: "changes", files: [], leftOut: 1 }), { kind: "files", files: [], leftOut: "1 more file isn't listed." });
});

test("a reading asks for its own task, and only the answer of the last one is shown", async () => {
  const waiting: ((response: Response) => void)[] = [];
  const paths: string[] = [];
  const views: ChangesView[] = [];
  const read = createChangesReader((path) => (paths.push(path), new Promise((resolve) => waiting.push(resolve))), "coder.example/t3", 7, (view) => views.push(view));
  assert.deepEqual([paths, views], [[], []]);
  const [first, second] = [read(), read()];
  waiting[1]?.(Response.json({ kind: "noWorktree" }));
  await second;
  waiting[0]?.(Response.json({ kind: "unknownBase" }));
  await first;
  assert.deepEqual(paths, Array(2).fill("/api/tasks/coder.example%2Ft3/changes?createdAtMilliseconds=7"));
  assert.deepEqual(views.map(({ kind }) => kind), ["reading", "reading", "message"]);
  assert.match(JSON.stringify(views.at(-1)), /worktree/);
});

test("a server that fails, is away or answers what isn't JSON gives the same sentence", async () => {
  const answers = [async () => new Response("{}", { status: 502 }), async () => Promise.reject(new Error("away")), async () => new Response("<html>")];
  for (const ask of answers) {
    const views: ChangesView[] = [];
    await createChangesReader(ask, "t3", 7, (view) => views.push(view))();
    assert.match(JSON.stringify(views.at(-1)), /couldn't be read/);
  }
});

test("only an agent with a repository and a branch is a task", () => {
  const agent = { address: "t1", createdAtMilliseconds: 1, machine: null, isReachable: true, agent: "droid", title: "Example", hasReportedStatus: true, status: "done", blockedKind: null, statusMessage: null, statusChangedAtMilliseconds: 1, noMessageBoxBecause: null, heldBecause: null, turn: 1, turnSeenInHerdr: 0, location: null, repository: "example", branch: "a" } as const;
  const isTask = (changes: object) => rowsOf([{ ...agent, ...changes }], new Map(), 2)[0]?.isTask;
  assert.deepEqual([isTask({}), isTask({ branch: null }), isTask({ repository: null })], [true, false, false]);
});
