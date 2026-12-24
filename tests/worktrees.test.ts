import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { createWorktrees } from "../server/adapters/git/worktrees.ts";
import { TerminalsError } from "../server/core/ports/terminals.ts";
import { createTerminals } from "../server/adapters/hc/terminals.ts";
import { createRepository } from "./repositories.ts";
import { answers, fakeSession, privateSession, realHc, type Session } from "./sessions.ts";

const hc = realHc();
const sessions: readonly { readonly name: string; readonly skip: string | false; readonly start: (context: TestContext) => Session }[] = [
  { name: "false hc", skip: false, start: fakeSession },
  { name: "real hc", skip: hc === null && "hc isn't installed", start: (context) => privateSession(context, hc ?? "") },
];

function fixture(session: Session) {
  const repository = createRepository(session.folder);
  const place = { machine: null, path: repository.path };
  const root = `${session.folder}/trees`;
  const commit = repository.git("rev-parse", "HEAD");
  return { ...repository, place, root, commit, worktrees: createWorktrees(createTerminals(session.options)) };
}

sessions.forEach(({ name, skip, start }) => {
  test(`${name}: a worktree is created from a commit, in a folder that Git makes`, { skip }, async (context) => {
    const { git, place, root, commit, worktrees } = fixture(start(context));
    const base = await worktrees.findBase(place, "main");
    assert.equal(base?.commit, commit);
    assert.equal(base?.committedAtMilliseconds, Number(git("show", "--no-patch", "--format=%ct")) * 1000);
    assert.equal(await worktrees.findBase(place, "missing"), null);
    const folder = await worktrees.findFolder(null, root, "fix-a");
    assert.deepEqual(folder, { path: `${root}/fix-a`, isTaken: false });
    assert.deepEqual(await worktrees.checkBranch(place, "fix/a"), { kind: "free" });
    assert.deepEqual(await worktrees.create({ repository: place, branch: "fix/a", baseCommit: commit, path: folder.path }), { kind: "created" });
    assert.equal(readFileSync(`${folder.path}/file`, "utf8"), "example");
    assert.deepEqual(await worktrees.checkBranch(place, "fix/a"), { kind: "taken", worktreePath: folder.path });
    assert.deepEqual([(await worktrees.findFolder(null, root, "fix-a")).isTaken, git("branch", "--show-current")], [true, "main"]);
  });

  test(`${name}: a creation that fails in the middle says that the branch was left`, { skip }, async (context) => {
    const session = start(context);
    const { git, place, commit, worktrees } = fixture(session);
    writeFileSync(`${session.folder}/file`, "");
    const result = await worktrees.create({ repository: place, branch: "left", baseCommit: commit, path: `${session.folder}/file/left` });
    assert.ok(result.kind === "failed" && result.leftBranch && !result.leftFolder && result.explanation !== "");
    assert.equal(git("rev-parse", "left"), commit);
    assert.deepEqual(await worktrees.checkBranch(place, "left"), { kind: "taken", worktreePath: null });
  });
});

test("a hook that fails leaves the folder, and the answer says so", async (context) => {
  const { path, place, root, commit, worktrees } = fixture(fakeSession(context));
  mkdirSync(`${path}/.git/hooks`, { recursive: true });
  writeFileSync(`${path}/.git/hooks/post-checkout`, "#!/bin/sh\necho example >&2\nexit 1\n");
  chmodSync(`${path}/.git/hooks/post-checkout`, 0o700);
  const result = await worktrees.create({ repository: place, branch: "a", baseCommit: commit, path: `${root}/a` });
  assert.ok(result.kind === "failed" && result.leftBranch && result.leftFolder && result.explanation.includes("example"));
  assert.ok(existsSync(`${root}/a/file`));
});

test("a folder is taken also when it is empty, a file or a link to nothing, and the root is followed to its real path", async (context) => {
  const session = fakeSession(context);
  const { worktrees } = fixture(session);
  mkdirSync(`${session.folder}/real/empty`, { recursive: true });
  writeFileSync(`${session.folder}/real/plain`, "");
  symlinkSync(`${session.folder}/nowhere`, `${session.folder}/real/broken`);
  symlinkSync(`${session.folder}/real`, `${session.folder}/linked`);
  for (const [name, isTaken] of [["empty", true], ["plain", true], ["broken", true], ["free", false]] as const) {
    assert.deepEqual(await worktrees.findFolder(null, `${session.folder}/linked`, name), { path: `${session.folder}/real/${name}`, isTaken });
  }
  assert.deepEqual(await worktrees.findFolder(null, `${session.folder}/new/deep`, "a"), { path: `${session.folder}/new/deep/a`, isTaken: false });
  symlinkSync(`${session.folder}/loop`, `${session.folder}/loop`);
  await assert.rejects(worktrees.findFolder(null, `${session.folder}/loop`, "a"));
});

test("names that look like options or commands stay names", async (context) => {
  const session = fakeSession(context);
  const { git, place, root, commit, worktrees } = fixture(session);
  for (const name of ["--all", "-d", "a b", "a..b", "a.lock", "$(touch executed)", "a;touch executed", "@{-1}"]) {
    assert.notEqual((await worktrees.checkBranch(place, name)).kind, "taken", name);
    assert.equal(await worktrees.findBase(place, name).catch(() => null), null, name);
  }
  assert.deepEqual(await worktrees.checkBranch(place, "a..b"), { kind: "invalid" });
  await worktrees.create({ repository: place, branch: "a", baseCommit: commit, path: `${root}/$(touch executed); b` });
  assert.ok(existsSync(`${root}/$(touch executed); b/file`));
  assert.deepEqual([git("status", "--short"), existsSync(`${session.folder}/executed`)], ["", false]);
});

test("a folder that isn't a repository is an error, never a missing base or a free branch", async (context) => {
  const session = fakeSession(context);
  const { worktrees } = fixture(session);
  const place = { machine: null, path: session.folder };
  await assert.rejects(worktrees.findBase(place, "main"));
  await assert.rejects(worktrees.checkBranch(place, "main"));
});

test("a creation is refused only when hc proves that Git didn't start, and is in doubt otherwise", async (context) => {
  const session = fakeSession(context);
  const { place, root, commit, worktrees } = fixture(session);
  const create = () => worktrees.create({ repository: place, branch: "a", baseCommit: commit, path: `${root}/a` });
  for (const kind of ["machine_unknown", "spawn_failed"]) {
    answers(session, { errorOutput: JSON.stringify({ error: { kind } }), code: 1 });
    assert.equal((await create()).kind, "failed", kind);
  }
  for (const answer of [{ errorOutput: `{"error":{"kind":"unavailable"}}`, code: 1 }, { output: `{"code":null,"timed_out":true}` }, { output: `{"code":null,"signal":9}` }, { output: "" }]) {
    answers(session, answer);
    assert.deepEqual(await create(), { kind: "unconfirmed" }, JSON.stringify(answer));
  }
});

test("a creation that failed is in doubt when what it left can't be checked", async () => {
  const worktrees = createWorktrees({ run: async ({ command }) => (command.includes("add") ? { exitCode: 1, output: "", errorOutput: "example" } : Promise.reject(new TerminalsError("example", true))) });
  assert.deepEqual(await worktrees.create({ repository: { machine: null, path: "/" }, branch: "a", baseCommit: "abc", path: "/a" }), { kind: "unconfirmed" });
});
