import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { createConflictReader } from "../server/adapters/git/conflicts.ts";
import { withoutMaintenance } from "./repositories.ts";
import { temporaryFolder } from "./team-folders.ts";

const lines = (changes: Readonly<Record<number, string>> = {}) => `${Array.from({ length: 30 }, (_, index) => changes[index] ?? `line ${index}`).join("\n")}\n`;

const filesIn = (folder: string): readonly string[] => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map(({ parentPath, name }) => join(parentPath, name)).toSorted();

// The repository has main and one worktree for each branch.
function place(context: TestContext, options: { readonly limitMilliseconds?: number; readonly path?: string } = {}) {
  const root = temporaryFolder(context);
  const repository = join(root, "garden");
  const environment = { HOME: root, PATH: options.path ?? process.env["PATH"], GIT_CONFIG_NOSYSTEM: "1", GIT_AUTHOR_NAME: "a", GIT_AUTHOR_EMAIL: "a@b.c", GIT_COMMITTER_NAME: "a", GIT_COMMITTER_EMAIL: "a@b.c" };
  const git = (folder: string, ...words: readonly string[]) => execFileSync("git", [...withoutMaintenance, "-C", folder, ...words], { env: { ...environment, PATH: process.env["PATH"] }, encoding: "utf8" }).trim();
  mkdirSync(repository);
  git(repository, "init", "-q", "-b", "main");
  const commit = (folder: string, files: Readonly<Record<string, string>>) => {
    Object.entries(files).forEach(([name, text]) => writeFileSync(join(folder, name), text));
    git(folder, "add", "-A");
    git(folder, "commit", "-qm", "change");
    return git(folder, "rev-parse", "HEAD");
  };
  commit(repository, { "a.txt": lines(), "b.txt": lines() });
  const worktree = (branch: string, files: Readonly<Record<string, string>>) => {
    const folder = join(root, branch);
    git(repository, "worktree", "add", "-q", "-b", branch, folder, "main");
    return { folder, commit: commit(folder, files) };
  };
  const objects = join(root, "team", "comparisons");
  const reader = createConflictReader({ environment: { ...environment, GIT_DIR: "/nowhere" }, folder: objects, ...(options.limitMilliseconds !== undefined && { limitMilliseconds: options.limitMilliseconds }) });
  return { root, repository, git, commit, worktree, reader, objects };
}

test("two branches that change the same line conflict in that file only, and different lines of a file don't", async (context) => {
  const { repository, worktree, reader } = place(context);
  const one = worktree("GARDEN-1", { "a.txt": lines({ 3: "one" }), "b.txt": lines({ 2: "one" }) });
  const two = worktree("GARDEN-2", { "a.txt": lines({ 3: "two" }), "b.txt": lines({ 25: "two" }) });
  assert.deepEqual(await reader.filesInConflict(repository, one.commit, two.commit), ["a.txt"]);
  assert.deepEqual(await reader.filesInConflict(repository, one.commit, one.commit), []);
});

test("the branches are the ones of the worktrees that are there, with main as this computer knows it", async (context) => {
  const { repository, git, worktree, reader, root } = place(context);
  const main = git(repository, "rev-parse", "main");
  const one = worktree("GARDEN-1", { "a.txt": "1\n" });
  git(repository, "worktree", "add", "-q", "--detach", join(root, "loose"), "main");
  git(repository, "branch", "without-worktree");
  assert.deepEqual(await reader.branchesOf(repository, "main"), { main, branches: [{ branch: "main", commit: main }, { branch: "GARDEN-1", commit: one.commit }] });
  await assert.rejects(reader.branchesOf(repository, "--all"));
  await assert.rejects(reader.branchesOf(root, "main"));
  assert.equal(await reader.branchesOf(join(root, "nowhere"), "main"), null);
});

test("a comparison writes nothing in the repository or in a worktree, also with work that isn't saved and in the middle of a join", async (context) => {
  const { repository, git, worktree, reader, objects } = place(context);
  const one = worktree("GARDEN-1", { "a.txt": lines({ 3: "one" }) });
  const two = worktree("GARDEN-2", { "a.txt": lines({ 3: "two" }) });
  assert.throws(() => git(one.folder, "merge", "-q", "GARDEN-2"));
  writeFileSync(join(two.folder, "b.txt"), "not saved");
  const seen = () => [repository, one.folder, two.folder].flatMap((folder) => filesIn(folder).map((name) => [name, statSync(name).mtimeMs, readFileSync(name, "latin1")]));
  const before = seen();
  await reader.branchesOf(repository, "main");
  assert.deepEqual(await reader.filesInConflict(repository, one.commit, two.commit), ["a.txt"]);
  assert.deepEqual(seen(), before);
  assert.deepEqual([filesIn(objects).length > 0, statSync(objects).mode & 0o777], [true, 0o700]);
  await reader.clean();
  assert.equal(existsSync(objects), false);
  await reader.clean();
});

test("no merge program of the configuration runs, and its file is taken as joined", async (context) => {
  const { repository, git, commit, worktree, reader, root } = place(context);
  commit(repository, { ".gitattributes": "a.txt merge=own\n" });
  git(repository, "config", "merge.own.driver", `touch ${join(root, "ran")}; false`);
  const one = worktree("GARDEN-1", { "a.txt": lines({ 3: "one" }), "b.txt": lines({ 3: "one" }) });
  const two = worktree("GARDEN-2", { "a.txt": lines({ 3: "two" }), "b.txt": lines({ 3: "two" }) });
  assert.deepEqual(await reader.filesInConflict(repository, one.commit, two.commit), ["b.txt"]);
  assert.equal(existsSync(join(root, "ran")), false);
});

test("no filter of the configuration runs", async (context) => {
  const { repository, git, commit, worktree, reader, root } = place(context);
  commit(repository, { ".gitattributes": "*.txt filter=own\n" });
  const one = worktree("GARDEN-1", { "a.txt": lines({ 3: "one" }) });
  const two = worktree("GARDEN-2", { "a.txt": lines({ 3: "two" }) });
  for (const name of ["clean", "smudge"]) git(repository, "config", `filter.own.${name}`, `touch ${join(root, "ran")}; cat`);
  git(repository, "config", "merge.renormalize", "true");
  assert.deepEqual(await reader.filesInConflict(repository, one.commit, two.commit), ["a.txt"]);
  assert.equal(existsSync(join(root, "ran")), false);
});

test("a git that fails or takes too long rejects", async (context) => {
  const { repository, worktree, reader, root } = place(context);
  const { commit } = worktree("GARDEN-1", { "a.txt": "1\n" });
  await assert.rejects(reader.filesInConflict(repository, commit, "0".repeat(40)), /failed/);
  await assert.rejects(reader.filesInConflict(repository, commit, "--help"), /not a commit/);
  const slow = join(root, "slow");
  mkdirSync(slow);
  writeFileSync(join(slow, "git"), "#!/bin/sh\nexec sleep 20\n");
  chmodSync(join(slow, "git"), 0o755);
  const late = createConflictReader({ environment: { PATH: `${slow}:/usr/bin:/bin` }, folder: join(root, "x"), limitMilliseconds: 200 });
  const start = Date.now();
  await assert.rejects(late.branchesOf(repository, "main"), /didn't end/);
  assert.ok(Date.now() - start < 5000);
});
