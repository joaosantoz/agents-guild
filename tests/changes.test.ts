import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import test, { type TestContext } from "node:test";
import { fileLimit } from "../server/adapters/git/changes.ts";
import { createWorktrees } from "../server/adapters/git/worktrees.ts";
import { createTerminals } from "../server/adapters/hc/terminals.ts";
import type { Terminal } from "../server/core/ports/terminals.ts";
import type { Changes, FileChange } from "../server/core/ports/worktrees.ts";
import { createChanges } from "../server/core/tasks/changes.ts";
import { changesRoutes } from "../server/http/changes.ts";
import { createRepository } from "./repositories.ts";
import { fakeSession, privateSession, realHc, type Session } from "./sessions.ts";

const author = ["-c", "user.name=Example", "-c", "user.email=example@example.com"];

function fixture(context: TestContext, start: (context: TestContext) => Session = fakeSession) {
  const session = start(context);
  const repository = createRepository(session.folder);
  const { git } = repository;
  // A commit can start a maintenance in the background, which writes under .git while the test reads it.
  git("config", "maintenance.auto", "false");
  git("config", "gc.auto", "0");
  writeFileSync(`${repository.path}/kept`, "one\ntwo\nthree\n");
  writeFileSync(`${repository.path}/moved`, "a\nb\nc\nd\ne\n");
  writeFileSync(`${repository.path}/removed`, "gone\n");
  git("add", ".");
  git(...author, "commit", "--quiet", "--message=files");
  const base = git("rev-parse", "HEAD");
  const tree = `${session.folder}/tree`;
  git("worktree", "add", "--quiet", "-b", "task", tree, base);
  const inTree = (...options: readonly string[]) => git("-C", tree, ...options);
  const write = (name: string, content: string | Uint8Array) => writeFileSync(`${tree}/${name}`, content);
  const worktrees = createWorktrees(createTerminals(session.options));
  const read = async () => {
    const changes = await worktrees.changesSince(null, tree, base);
    return changes.kind === "changes" ? changes : assert.fail(changes.kind);
  };
  return { ...repository, session, base, tree, inTree, write, worktrees, read };
}

// The path of a program, also when the shell has one of its own with the same name.
const programAt = (name: string) => execFileSync("which", [name], { encoding: "utf8" }).trim();

const byPath = ({ files }: Extract<Changes, { readonly kind: "changes" }>) => Object.fromEntries(files.map(({ path, ...file }) => [path, file]));
const change = (kind: FileChange["kind"], lines: FileChange["lines"], previousPath: string | null = null) => ({ kind, lines, previousPath });
const counted = (added: number, removed: number) => ({ added, removed });

// The content of every file under .git, so that a write of any kind shows.
function gitFolder(path: string): string {
  const entries = readdirSync(`${path}/.git`, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile());
  return entries.map((entry) => `${entry.parentPath}/${entry.name}`).toSorted().map((file) => `${file} ${createHash("sha256").update(readFileSync(file)).digest("hex")} ${statSync(file).mtimeMs}`).join("\n");
}

const hc = realHc();
const sessions: readonly { readonly name: string; readonly skip: string | false; readonly start: (context: TestContext) => Session }[] = [
  { name: "false hc", skip: false, start: fakeSession },
  { name: "real hc", skip: hc === null && "hc isn't installed", start: (context) => privateSession(context, hc ?? "") },
];

sessions.forEach(({ name, skip, start }) => {
  test(`${name}: every kind of change is listed, committed or not, and nothing is written`, { skip }, async (context) => {
    const { path, inTree, write, read, tree } = fixture(context, start);
    write("committed", "1\n2\n");
    inTree("add", "committed");
    inTree(...author, "commit", "--quiet", "--message=agent");
    write("kept", "one\n2\nthree\nfour\n");
    write("new", "x\ny");
    write("empty", "");
    write("image", new Uint8Array([0, 1, 2, 0]));
    write("-a name\nwith a break", "z\n");
    write("-", "z\n");
    rmSync(`${tree}/removed`);
    inTree("mv", "moved", "renamed to");
    const before = gitFolder(path);
    assert.deepEqual(byPath(await read()), {
      committed: change("added", counted(2, 0)),
      kept: change("modified", counted(2, 1)),
      removed: change("removed", counted(0, 1)),
      "renamed to": change("renamed", counted(0, 0), "moved"),
      new: change("added", counted(2, 0)),
      empty: change("added", counted(0, 0)),
      image: change("added", "binary"),
      "-a name\nwith a break": change("added", counted(1, 0)),
      "-": change("added", counted(1, 0)),
    });
    assert.equal(gitFolder(path), before);
  });
});

test("a task that changed nothing says so, also after a file was only touched and the base moved on", async (context) => {
  const { path, git, tree, read } = fixture(context);
  writeFileSync(`${path}/later`, "later\n");
  git("add", "later");
  git(...author, "commit", "--quiet", "--message=later");
  utimesSync(`${tree}/kept`, new Date(0), new Date(0));
  const before = gitFolder(path);
  assert.deepEqual(await read(), { kind: "changes", files: [], leftOut: 0 });
  assert.equal(gitFolder(path), before);
});

test("files that were only touched are never counted, also past the limit of bytes", async (context) => {
  const { git, tree, inTree, write, worktrees } = fixture(context);
  const names = Array.from({ length: 500 }, (_, index) => `${"t".repeat(200)}-${String(index).padStart(5, "0")}`);
  names.forEach((name) => write(name, "x\n"));
  write("image", new Uint8Array([0, 1]));
  inTree("add", ".");
  inTree(...author, "commit", "--quiet", "--message=many");
  const base = git("-C", tree, "rev-parse", "HEAD");
  [...names, "image"].forEach((name) => utimesSync(`${tree}/${name}`, new Date(0), new Date(0)));
  assert.deepEqual(await worktrees.changesSince(null, tree, base), { kind: "changes", files: [], leftOut: 0 });
  write(names.at(-1) ?? "", "changed\n");
  assert.deepEqual(await worktrees.changesSince(null, tree, base), { kind: "changes", files: [{ path: names.at(-1), previousPath: null, kind: "modified", lines: counted(1, 1) }], leftOut: 0 });
});

test("a change that keeps the size, made in the same second as the index, is seen", async (context) => {
  const { write, read, inTree } = fixture(context);
  write("kept", "one\ntwo\nthree\n");
  inTree("add", "kept");
  write("kept", "one\ntwo\nTHREE\n");
  assert.deepEqual(byPath(await read()), { kept: change("modified", counted(1, 1)) });
});

// An hc that only runs programs, in sh: the false hc starts a Node for each one, most of the time of a reading with a filter.
function shellHc(session: Session) {
  const command = `${session.folder}/shell-hc`;
  writeFileSync(command, `#!/bin/sh
while [ "$1" != -- ]; do
  case "$1" in --cwd=*) cd "\${1#--cwd=}" || exit 1 ;; esac
  shift
done
shift
"$@" > ${session.folder}/out.$$ 2> ${session.folder}/err.$$
printf '{"code":%s,"timed_out":false,"stdout":"%s","stderr":"%s"}\\n' "$?" "$(base64 < ${session.folder}/out.$$ | tr -d '\\n')" "$(base64 < ${session.folder}/err.$$ | tr -d '\\n')"
`);
  chmodSync(command, 0o700);
  return createWorktrees(createTerminals({ ...session.options, command }));
}

test("a git-lfs file that didn't change isn't listed, in a new worktree or after it was touched", async (context) => {
  const { session, path, git, tree, write, inTree } = fixture(context);
  const worktrees = shellHc(session);
  const clean = `${session.folder}/clean`;
  writeFileSync(clean, `#!/bin/sh
cat > ${session.folder}/content
printf 'version https://git-lfs.github.com/spec/v1\\noid sha256:%s\\nsize %s\\n' "$({ sha256sum || shasum -a 256; } 2>/dev/null < ${session.folder}/content | cut -c 1-64)" $(($(wc -c < ${session.folder}/content)))
`);
  chmodSync(clean, 0o700);
  git("config", "filter.lfs.clean", clean);
  git("config", "filter.lfs.required", "true");
  writeFileSync(`${path}/.git/info/attributes`, "*.bin filter=lfs\n");
  const names = ["one.bin", "two * [x].bin"];
  names.forEach((name) => write(name, `content of ${name}\n`));
  inTree("add", ".");
  inTree(...author, "commit", "--quiet", "--message=lfs");
  const base = inTree("rev-parse", "HEAD");
  assert.match(inTree("cat-file", "blob", "HEAD:one.bin"), /^version https:\/\/git-lfs/);
  const nothing = { kind: "changes", files: [], leftOut: 0 };
  assert.deepEqual(await worktrees.changesSince(null, tree, base), nothing);
  names.forEach((name) => utimesSync(`${tree}/${name}`, new Date(0), new Date(0)));
  const before = gitFolder(path);
  assert.deepEqual(await worktrees.changesSince(null, tree, base), nothing);
  assert.equal(gitFolder(path), before);
  write("one.bin", "CONTENT of one.bin\n");
  chmodSync(`${tree}/two * [x].bin`, 0o755);
  const changed = await worktrees.changesSince(null, tree, base);
  assert.deepEqual(changed.kind === "changes" && byPath(changed), { "one.bin": change("modified", "notCounted"), "two * [x].bin": change("modified", "notCounted") });
});

test("without a program of SHA-256, a git-lfs file is unverified and never taken for unchanged", async (context) => {
  const { session, path, git, tree, write, inTree } = fixture(context);
  const object = "0".repeat(64);
  write("one.bin", `version https://git-lfs.github.com/spec/v1\noid sha256:${object}\nsize 4\n`);
  inTree("add", ".");
  inTree(...author, "commit", "--quiet", "--message=pointer");
  const base = inTree("rev-parse", "HEAD");
  git("config", "filter.lfs.clean", "cat");
  writeFileSync(`${path}/.git/info/attributes`, "*.bin filter=lfs\n");
  write("one.bin", "new\n");
  const bin = `${session.folder}/bin`;
  mkdirSync(bin);
  for (const name of ["cp", "cut", "env", "git", "head", "mktemp", "node", "rm", "sh", "test", "tr", "wc", "xargs"]) {
    symlinkSync(name === "node" ? process.execPath : programAt(name), `${bin}/${name}`);
  }
  const worktrees = createWorktrees(createTerminals({ command: session.options.command, environment: { ...session.options.environment, PATH: bin } }));
  const changes = await worktrees.changesSince(null, tree, base);
  assert.deepEqual(changes.kind === "changes" && byPath(changes), { "one.bin": change("unverified", "notCounted") });
});

// Wrappers in front of the PATH, which write down each program that starts. "before" runs in the one of Git.
function watched(session: Session, before = "") {
  const bin = `${session.folder}/bin`;
  mkdirSync(bin);
  for (const name of ["cat", "cut", "env", "find", "git", "head", "mktemp", "rm", "sh", "tr", "wc", "xargs"]) {
    writeFileSync(`${bin}/${name}`, `#!/bin/sh\necho ${name} >> ${session.folder}/started\n${name === "git" ? before : ""}\nexec ${programAt(name)} "$@"\n`);
    chmodSync(`${bin}/${name}`, 0o700);
  }
  const environment = { ...session.options.environment, PATH: `${bin}:${process.env.PATH}` };
  const worktrees = createWorktrees(createTerminals({ command: session.options.command, environment }));
  const started = () => readFileSync(`${session.folder}/started`, "utf8").split("\n").length;
  return { worktrees, started };
}

const longestName = (index: number) => `${"l".repeat(251)}-${String(index).padStart(3, "0")}`;

test("the programs that start don't grow with the number of new files, also with the longest names", async (context) => {
  const { session, tree, base, write } = fixture(context);
  const { worktrees, started } = watched(session);
  const startedFor = async (files: number) => {
    Array.from({ length: files }, (_, index) => write(longestName(index), "x\n"));
    rmSync(`${session.folder}/started`, { force: true });
    const changes = await worktrees.changesSince(null, tree, base);
    assert.ok(changes.kind === "changes" && changes.files.length === files);
    assert.deepEqual(new Set(changes.files.map(({ lines }) => JSON.stringify(lines))), new Set([JSON.stringify(counted(1, 0))]));
    return started();
  };
  const few = await startedFor(10);
  assert.ok((await startedFor(200)) - few <= 2);
});

test("each new file has its own answer: empty, without a last break, at the limit of size and with names of every kind", async (context) => {
  const { path, tree, write, read } = fixture(context);
  writeFileSync(`${path}/.git/info/attributes`, "*.blob binary\n");
  const limit = "x\n".repeat(512 * 1024);
  const contents = { empty: "", "empty.blob": "", "text.blob": "x\n", nobreak: "a\nb", exact: limit, over: `${limit}x`, 'q"u': "x\n", "back\\slash": "x\n", ":(glob)*": "x\n", "-dash": "x\n", "git~1": "x\n", ".git.": "x\n" };
  Object.entries(contents).forEach(([name, content]) => write(name, content));
  write("unreadable", "x\n");
  chmodSync(`${tree}/unreadable`, 0);
  const one = change("added", counted(1, 0));
  assert.deepEqual(byPath(await read()), {
    empty: change("added", counted(0, 0)),
    "empty.blob": change("added", "binary"),
    "text.blob": change("added", "binary"),
    nobreak: change("added", counted(2, 0)),
    exact: change("added", counted(512 * 1024, 0)),
    over: change("added", "notCounted"),
    'q"u': one,
    "back\\slash": one,
    ":(glob)*": one,
    "-dash": one,
    "git~1": one,
    ".git.": one,
    unreadable: change("added", "notCounted"),
  });
});

test("a new file that goes away during the count is the only one left without lines", async (context) => {
  const { session, tree, base, write } = fixture(context);
  write("stays", "1\n2\n");
  write("goes", "1\n");
  write("empty", "");
  const { worktrees } = watched(session, `case " $* " in *" --index-info "*) rm -f ${tree}/goes ;; esac`);
  const changes = await worktrees.changesSince(null, tree, base);
  assert.deepEqual(changes.kind === "changes" && byPath(changes), { stays: change("added", counted(2, 0)), goes: change("added", "notCounted"), empty: change("added", counted(0, 0)) });
});

test("when Git can't count them all at once it counts one by one, and only the file that failed has no lines", async (context) => {
  const { session, tree, base, write } = fixture(context);
  write("stays", "1\n2\n");
  write("fails", "1\n");
  write("empty", "");
  write("image", new Uint8Array([0, 1]));
  const { worktrees } = watched(session, `case " $* " in *" diff-files -z --numstat --diff-filter=M "*) chmod 000 ${tree}/fails; exit 128 ;; esac`);
  const changes = await worktrees.changesSince(null, tree, base);
  assert.deepEqual(changes.kind === "changes" && byPath(changes), { stays: change("added", counted(2, 0)), fails: change("added", "notCounted"), empty: change("added", counted(0, 0)), image: change("added", "binary") });
});

test("with core.ignoreStat in Git, the lines of new files are still counted", async (context) => {
  const { git, write, read } = fixture(context);
  git("config", "core.ignoreStat", "true");
  write("new", "1\n2\n");
  assert.deepEqual(byPath(await read()), { new: change("added", counted(2, 0)) });
});

test("a tab in a name doesn't mix the lines of two files", async (context) => {
  const { write, read, inTree } = fixture(context);
  write("a", "1\n");
  write("a\tb", "1\n2\n3\n");
  inTree("add", ".");
  assert.deepEqual(byPath(await read()), { a: change("added", counted(1, 0)), "a\tb": change("added", counted(3, 0)) });
});

test("a binary file that changed is told apart", async (context) => {
  const { write, read } = fixture(context);
  write("kept", new Uint8Array([0, 1]));
  assert.deepEqual(byPath(await read()), { kept: change("modified", "binary") });
});

test("a worktree that was removed, or a folder inside another repository, has no changes to show", async (context) => {
  const { path, tree, base, worktrees } = fixture(context);
  mkdirSync(`${path}/inside`);
  assert.deepEqual(await worktrees.changesSince(null, `${path}/inside`, base), { kind: "noWorktree" });
  rmSync(tree, { recursive: true });
  assert.deepEqual(await worktrees.changesSince(null, tree, base), { kind: "noWorktree" });
});

test("a base that isn't a whole commit of the repository is unknown", async (context) => {
  const { tree, base, worktrees, inTree } = fixture(context);
  const wrong = ["", "HEAD", "main", "--output=x", base.slice(0, 39), `${base}0`, "0".repeat(40), inTree("rev-parse", "HEAD:kept")];
  for (const commit of wrong) assert.deepEqual(await worktrees.changesSince(null, tree, commit), { kind: "unknownBase" }, commit);
});

test("no program of the repository runs, and the lines of a filtered file aren't counted", async (context) => {
  const { session, path, git, tree, write, read } = fixture(context);
  mkdirSync(`${path}/.git/hooks`, { recursive: true });
  const program = `${session.folder}/program`;
  writeFileSync(program, `#!/bin/sh\ntouch ${session.folder}/executed\ncat\n`);
  chmodSync(program, 0o700);
  for (const name of ["large", "a=b"]) {
    git("config", `filter.${name}.clean`, program);
    git("config", `filter.${name}.smudge`, program);
    git("config", `filter.${name}.process`, program);
    git("config", `filter.${name}.required`, "true");
  }
  git("config", "diff.external", program);
  git("config", "diff.text.textconv", program);
  git("config", "core.fsmonitor", program);
  for (const name of ["indexed", "a.b=c"]) {
    git("config", `hook.${name}.command`, program);
    git("config", `hook.${name}.event`, "post-index-change");
  }
  writeFileSync(`${path}/.git/hooks/post-index-change`, readFileSync(program));
  chmodSync(`${path}/.git/hooks/post-index-change`, 0o700);
  writeFileSync(`${path}/.git/info/attributes`, "kept filter=large diff=text\nstored filter=a=b\nmoved diff=text\n");
  write("kept", "other\n");
  write("moved", "other\n");
  write("stored", "new\n");
  utimesSync(`${tree}/removed`, new Date(0), new Date(0));
  assert.deepEqual(byPath(await read()), { kept: change("unverified", "notCounted"), moved: change("modified", counted(1, 5)), stored: change("added", "notCounted") });
  assert.equal(existsSync(`${session.folder}/executed`), false);
});

test("a new link is listed, and nothing of where it goes is read", async (context) => {
  const { session, tree, read } = fixture(context);
  mkdirSync(`${session.folder}/outside`);
  writeFileSync(`${session.folder}/outside/secret`, "secret\n");
  symlinkSync(`${session.folder}/outside`, `${tree}/folder`);
  symlinkSync(`${session.folder}/outside/secret`, `${tree}/to-file`);
  assert.deepEqual(byPath(await read()), { "to-file": change("added", "notCounted"), folder: change("added", "notCounted") });
});

test("a large new file and another repository inside aren't counted", async (context) => {
  const { git, tree, write, read } = fixture(context);
  write("large", "line\n".repeat(300_000));
  git("init", "--quiet", `${tree}/nested`);
  writeFileSync(`${tree}/nested/file`, "x\n");
  assert.deepEqual(byPath(await read()), { large: change("added", "notCounted"), "nested/": change("added", "notCounted") });
});

test("a submodule is not entered", async (context) => {
  const { session, git, tree, worktrees, inTree } = fixture(context);
  git("init", "--quiet", `${session.folder}/other`);
  git("-C", `${session.folder}/other`, ...author, "commit", "--quiet", "--allow-empty", "--message=other");
  inTree("-c", "protocol.file.allow=always", "submodule", "--quiet", "add", `${session.folder}/other`, "sub");
  inTree(...author, "commit", "--quiet", "--message=sub");
  // A filter that only the submodule has would run if Git looked inside it.
  git("-C", `${session.folder}/other`, ...author, "commit", "--quiet", "--allow-empty", "--message=later");
  writeFileSync(`${tree}/sub/file`, "x\n");
  inTree("-C", "sub", "add", "file");
  inTree("-C", "sub", ...author, "commit", "--quiet", "--message=file");
  inTree("add", "sub");
  inTree(...author, "commit", "--quiet", "--message=sub file");
  const program = `${session.folder}/program`;
  writeFileSync(program, `#!/bin/sh\ntouch ${session.folder}/executed\ncat\n`);
  chmodSync(program, 0o700);
  inTree("-C", "sub", "config", "filter.inside.clean", program);
  writeFileSync(`${session.folder}/attributes`, "file filter=inside\n");
  inTree("-C", "sub", "config", "core.attributesFile", `${session.folder}/attributes`);
  utimesSync(`${tree}/sub/file`, new Date(0), new Date(0));
  assert.deepEqual(await worktrees.changesSince(null, tree, inTree("rev-parse", "HEAD")), { kind: "changes", files: [], leftOut: 0 });
  assert.equal(existsSync(`${session.folder}/executed`), false);
});

test("with more files than the limit, the answer says how many were left out", async (context) => {
  const { write, read, tree } = fixture(context);
  rmSync(`${tree}/removed`);
  Array.from({ length: fileLimit + 20 }, (_, index) => write(`new-${index}`, "x\n"));
  const { files, leftOut } = await read();
  assert.deepEqual([files.length, leftOut], [fileLimit, 21]);
});

const longNames = Array.from({ length: 450 }, (_, index) => `${"n".repeat(240)}-${index}`);

test("a list of new names longer than the limit of bytes is cut, and still counted", async (context) => {
  const { write, read } = fixture(context);
  longNames.forEach((name) => write(name, "x\n"));
  const { files, leftOut } = await read();
  assert.deepEqual([files.length, leftOut], [fileLimit, longNames.length - fileLimit]);
});

test("a list of tracked names longer than the limit of bytes is cut, and still counted", async (context) => {
  const { write, read, inTree, tree } = fixture(context);
  longNames.forEach((name) => write(name, "x\n"));
  inTree("add", ".");
  renameSync(`${tree}/kept`, `${tree}/kept again`);
  const { files, leftOut } = await read();
  assert.deepEqual([files.length, files.length + leftOut], [fileLimit, longNames.length + 2]);
});

const terminalOf = (labels: Record<string, string>) => ({ session: { address: { machine: "coder.example", terminal: "t3" }, createdAtMilliseconds: 7 }, directory: "/trees/a", labels }) as unknown as Terminal;

test("the folder and the base come from the terminal of the task", async () => {
  const asked: unknown[] = [];
  const answer = { kind: "noWorktree" } as const;
  const changesOf = (labels: Record<string, string> | null) =>
    createChanges({ terminals: { read: async () => labels && terminalOf(labels) }, worktrees: { changesSince: async (...given) => (asked.push(given), answer) } });
  const task = { "guild.branch": "a", "guild.base": "abc" };
  assert.equal(await changesOf(task)("coder.example/t3", 7), answer);
  assert.deepEqual(asked, [["coder.example", "/trees/a", "abc"]]);
  assert.equal(await changesOf(task)("coder.example/t3", 8), null);
  assert.equal(await changesOf(task)("/trees/a", 7), null);
  assert.equal(await changesOf({ "guild.base": "abc" })("coder.example/t3", 7), null);
  assert.equal(await changesOf(null)("coder.example/t3", 7), null);
  assert.deepEqual(await changesOf({ "guild.branch": "a" })("coder.example/t3", 7), { kind: "unknownBase" });
  assert.equal(asked.length, 1);
});

async function answerOf(changesOf: Parameters<typeof changesRoutes>[0]) {
  const [route = assert.fail("no route")] = changesRoutes(changesOf);
  return route.answer({ parameters: { address: "t3" }, query: new URLSearchParams("createdAtMilliseconds=7"), body: null });
}

test("the route answers the changes, a task that isn't listed and a failure without its text", async () => {
  assert.deepEqual(await answerOf(async (address, created) => (address === "t3" && created === 7 ? { kind: "unknownBase" } : null)), { status: 200, body: { kind: "unknownBase" } });
  assert.equal((await answerOf(async () => null)).status, 404);
  const failed = await answerOf(async () => Promise.reject(new Error("/a/path")));
  assert.equal(failed.status, 502);
  assert.doesNotMatch(JSON.stringify(failed), /path/);
});
