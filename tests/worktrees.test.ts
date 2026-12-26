import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { createWorktrees } from "../server/adapters/git/worktrees.ts";
import { type CommandResult, TerminalsError } from "../server/core/ports/terminals.ts";
import { createTerminals } from "../server/adapters/hc/terminals.ts";
import { createRepository } from "./repositories.ts";
import { answers, commandsOf, fakeSession, privateSession, realHc, type Session, until } from "./sessions.ts";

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
    const folder = await worktrees.findFolder(place, root, "fix-a");
    assert.deepEqual(folder, { path: `${root}/fix-a`, use: "free" });
    assert.deepEqual(await worktrees.checkBranch(place, "fix/a"), { kind: "free" });
    assert.deepEqual(await worktrees.create({ repository: place, branch: "fix/a", baseCommit: commit, path: folder.path }), { kind: "created" });
    assert.equal(readFileSync(`${folder.path}/file`, "utf8"), "example");
    assert.deepEqual(await worktrees.checkBranch(place, "fix/a"), { kind: "taken", branch: "fix/a", worktreePath: folder.path, isMissing: false });
    assert.deepEqual([(await worktrees.findFolder(place, root, "fix-a")).use, git("branch", "--show-current")], ["taken", "main"]);
  });

  test(`${name}: a creation that fails in the middle says that the branch was left`, { skip }, async (context) => {
    const session = start(context);
    const { git, place, commit, worktrees } = fixture(session);
    writeFileSync(`${session.folder}/file`, "");
    const result = await worktrees.create({ repository: place, branch: "left", baseCommit: commit, path: `${session.folder}/file/left` });
    assert.ok(result.kind === "failed" && result.leftBranch && !result.leftFolder && result.explanation !== "");
    assert.equal(git("rev-parse", "left"), commit);
    assert.deepEqual(await worktrees.checkBranch(place, "left"), { kind: "taken", branch: "left", worktreePath: null, isMissing: false });
  });
});

async function withFeature(context: TestContext) {
  const session = fakeSession(context);
  const made = fixture(session);
  const { git, place, root, commit, worktrees } = made;
  const path = `${root}/feature`;
  assert.deepEqual(await worktrees.create({ repository: place, branch: "feature", baseCommit: commit, path }), { kind: "created" });
  git("branch", "alone");
  const ignoresCase = existsSync(`${session.folder}/REPOSITORY`);
  return { ...made, feature: path, ignoresCase };
}

test("where case doesn't count, another case of a name shows the branch and the worktree that exist, also after Git packs the names", async (context) => {
  const { git, place, feature, worktrees } = await withFeature(context);
  git("config", "core.ignorecase", "true");
  const check = () => Promise.all(["Feature", "FEATURE", "feature", "Alone", "featur", "feature2"].map((name) => worktrees.checkBranch(place, name)));
  const found = { kind: "taken", branch: "feature", worktreePath: feature, isMissing: false };
  const expected = [found, found, found, { kind: "taken", branch: "alone", worktreePath: null, isMissing: false }, { kind: "free" }, { kind: "free" }];
  assert.deepEqual(await check(), expected);
  git("pack-refs", "--all");
  assert.deepEqual(await check(), expected);
});

test("a worktree that wrote the name of its branch in another case is still found", async (context) => {
  const { git, place, feature, worktrees } = await withFeature(context);
  git("config", "core.ignorecase", "true");
  writeFileSync(`${place.path}/.git/worktrees/feature/HEAD`, "ref: refs/heads/FEATURE\n");
  assert.deepEqual(await worktrees.checkBranch(place, "feature"), { kind: "taken", branch: "feature", worktreePath: feature, isMissing: false });
});

test("the disk decides when the setting of Git doesn't say that case doesn't count", async (context) => {
  const { git, place, feature, ignoresCase, worktrees } = await withFeature(context);
  git("config", "core.ignorecase", "false");
  assert.deepEqual(await worktrees.checkBranch(place, "Feature"), ignoresCase ? { kind: "taken", branch: "feature", worktreePath: feature, isMissing: false } : { kind: "free" });
  if (ignoresCase) return;
  git("branch", "Feature");
  assert.deepEqual(await Promise.all(["Feature", "feature"].map((name) => worktrees.checkBranch(place, name))), [{ kind: "taken", branch: "Feature", worktreePath: null, isMissing: false }, { kind: "taken", branch: "feature", worktreePath: feature, isMissing: false }]);
});

function programAt(file: string, text: string): string {
  writeFileSync(file, `#!/bin/sh\n${text}\n`);
  chmodSync(file, 0o700);
  return file;
}

test("a creation runs no hook and no file watcher of the repository, and a filter still brings its file", async (context) => {
  const session = fakeSession(context);
  const { git, path, place, root, worktrees } = fixture(session);
  const markedBy = (name: string) => `touch '${session.folder}/ran-${name}'`;
  mkdirSync(`${path}/.git/hooks`, { recursive: true });
  ["post-checkout", "reference-transaction", "post-index-change"].forEach((name) => programAt(`${path}/.git/hooks/${name}`, markedBy(name)));
  git("config", "filter.large.clean", "cat >/dev/null; echo pointer");
  git("config", "filter.large.smudge", "cat >/dev/null; echo content");
  git("config", "filter.large.required", "true");
  writeFileSync(`${path}/.gitattributes`, "*.bin filter=large\n");
  writeFileSync(`${path}/one.bin`, "content\n");
  git("add", ".");
  git("-c", "user.name=Example", "-c", "user.email=example@example.com", "-c", "core.hooksPath=/dev/null", "commit", "--quiet", "--message=large");
  assert.equal(git("cat-file", "blob", "HEAD:one.bin"), "pointer");
  const commit = git("rev-parse", "HEAD");
  git("config", "core.fsmonitor", programAt(`${session.folder}/watcher`, `${markedBy("watcher")}\nexit 1`));
  for (const name of ["named", "a.b=c"]) {
    git("config", `hook.${name}.command`, programAt(`${session.folder}/${name}`, markedBy(name)));
    git("config", `hook.${name}.event`, "post-checkout");
  }
  const marks = () => readdirSync(session.folder).filter((name) => name.startsWith("ran-"));
  marks().forEach((name) => rmSync(`${session.folder}/${name}`));
  assert.deepEqual(await worktrees.create({ repository: place, branch: "a", baseCommit: commit, path: `${root}/a` }), { kind: "created" });
  assert.deepEqual([marks(), readFileSync(`${root}/a/one.bin`, "utf8")], [[], "content\n"]);
});

const ended = (exitCode: number) => ({ exitCode, output: "", errorOutput: " example\n" });

test("a creation that fails says what was left, and none begins when the hooks can't be listed", async () => {
  const worktree = { repository: { machine: null, path: "/" }, branch: "a", baseCommit: "abc", path: "/a" };
  const added: boolean[] = [];
  const withList = (list: () => Promise<CommandResult>) =>
    createWorktrees({
      run: async ({ command }) => {
        if (command.includes("config")) return list();
        added.push(command.includes("add"));
        return ended(command.includes("add") ? 128 : 0);
      },
    });
  for (const list of [async () => ended(128), () => Promise.reject(new TerminalsError("example", false))]) {
    assert.deepEqual(await withList(list).create(worktree), { kind: "failed", explanation: "Git couldn't list the hooks of the repository.", leftBranch: false, leftFolder: false });
  }
  assert.deepEqual(added, []);
  assert.deepEqual(await withList(async () => ended(1)).create(worktree), { kind: "failed", explanation: "example", leftBranch: true, leftFolder: true });
});

test("a folder is taken also when it is empty, a file or a link to nothing, and the root is followed to its real path", async (context) => {
  const session = fakeSession(context);
  const { place, worktrees } = fixture(session);
  mkdirSync(`${session.folder}/real/empty`, { recursive: true });
  writeFileSync(`${session.folder}/real/plain`, "");
  symlinkSync(`${session.folder}/nowhere`, `${session.folder}/real/broken`);
  symlinkSync(`${session.folder}/real`, `${session.folder}/linked`);
  for (const [name, use] of [["empty", "taken"], ["plain", "taken"], ["broken", "taken"], ["free", "free"]] as const) {
    assert.deepEqual(await worktrees.findFolder(place, `${session.folder}/linked`, name), { path: `${session.folder}/real/${name}`, use });
  }
  assert.deepEqual(await worktrees.findFolder(place, `${session.folder}/new/deep`, "a"), { path: `${session.folder}/new/deep/a`, use: "free" });
  symlinkSync(`${session.folder}/loop`, `${session.folder}/loop`);
  await assert.rejects(worktrees.findFolder(place, `${session.folder}/loop`, "a"));
});

test("a worktree whose folder was deleted by hand is missing, and neither its branch nor its folder is used again", async (context) => {
  const session = fakeSession(context);
  const { git, place, root: trees, commit, worktrees } = fixture(session);
  const root = `${trees}/deep`;
  await worktrees.create({ repository: place, branch: "a/b", baseCommit: commit, path: `${root}/a-b` });
  const seen = async () => [await worktrees.checkBranch(place, "a/b"), await worktrees.findFolder(place, root, "a-b"), (await worktrees.findFolder(place, root, "a")).use];
  const missing = [{ kind: "taken", branch: "a/b", worktreePath: `${root}/a-b`, isMissing: true }, { path: `${root}/a-b`, use: "missing" }, "free"];
  rmSync(`${root}/a-b`, { recursive: true });
  const before = git("worktree", "list", "--porcelain");
  assert.deepEqual(await seen(), missing);
  rmSync(trees, { recursive: true });
  assert.deepEqual(await seen(), missing);
  symlinkSync(session.folder, `${session.folder}/linked`);
  assert.deepEqual(await worktrees.findFolder(place, `${session.folder}/linked/trees/deep`, "a-b"), missing[1]);
  assert.equal(git("worktree", "list", "--porcelain"), before);
  git("config", "core.ignorecase", "true");
  assert.equal((await worktrees.findFolder(place, root, "A-B")).use, "missing");
  git("config", "core.ignorecase", "false");
  assert.equal((await worktrees.findFolder(place, root, "A-B")).use, "free");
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
  // It asks three things together and refuses with the first answer, so the others can still write in the folder that the end of the test removes.
  await until(() => commandsOf(session).length === 0);
});

test("a creation is refused only when hc proves that Git didn't start, and is in doubt otherwise", async (context) => {
  const session = fakeSession(context);
  const { place, root, commit } = fixture(session);
  const terminals = createTerminals(session.options);
  // The answers of hc are only for the creation, and not for the list of hooks that comes before.
  const worktrees = createWorktrees({ run: async (request) => (request.command.includes("add") ? terminals.run(request) : { exitCode: 1, output: "", errorOutput: "" }) });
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
  const worktrees = createWorktrees({ run: async ({ command }) => (command.includes("add") || command.includes("config") ? { exitCode: 1, output: "", errorOutput: "example" } : Promise.reject(new TerminalsError("example", true))) });
  assert.deepEqual(await worktrees.create({ repository: { machine: null, path: "/" }, branch: "a", baseCommit: "abc", path: "/a" }), { kind: "unconfirmed" });
});
