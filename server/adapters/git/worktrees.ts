import { posix } from "node:path";
import { TerminalsError, type CommandResult, type Terminals } from "../../core/ports/terminals.ts";
import { changesReader } from "./changes.ts";
import { listPrograms, namedHooksOff, programsOff, variablesOf } from "./settings.ts";
import type { BranchUse, Creation, NewWorktree, RepositoryPlace, Worktrees } from "../../core/ports/worktrees.ts";

const checkSeconds = 30;
const creationSeconds = 600;
const longestExplanation = 500;

const branchReference = (branch: string) => `refs/heads/${branch}`;
const withoutLastBreak = (text: string) => text.replace(/\n$/, "");

function failed(command: string): never {
  throw new Error(`${command} failed`);
}

function creationWithoutAnswer(error: unknown): Creation {
  if (!(error instanceof TerminalsError) || !error.nothingHappened) return { kind: "unconfirmed" };
  return { kind: "failed", explanation: "Git didn't start.", leftBranch: false, leftFolder: false };
}

const isSameIgnoringCase = (one: string, other: string) => one.toLowerCase() === other.toLowerCase();

const inList = (names: readonly string[], name: string, ignoresCase: boolean): string | null => names.find((one) => one === name) ?? (ignoresCase ? names.find((one) => isSameIgnoringCase(one, name)) : null) ?? null;

function worktreeOf(branch: string, list: string, ignoresCase: boolean): string | null {
  const blocks = list.split("\n\n").map((text) => text.split("\n"));
  const line = inList(blocks.flat(), `branch ${branchReference(branch)}`, ignoresCase);
  const block = line === null ? undefined : blocks.find((lines) => lines.includes(line));
  return block?.find((text) => text.startsWith("worktree "))?.slice("worktree ".length) ?? null;
}

export function createWorktrees(terminals: Pick<Terminals, "run">): Worktrees {
  const check = (machine: string | null, ...command: readonly string[]) => terminals.run({ machine, directory: "/", command, timeoutSeconds: checkSeconds });
  const git = ({ machine, path }: RepositoryPlace, ...options: readonly string[]) => terminals.run({ machine, directory: path, command: ["git", ...options], timeoutSeconds: checkSeconds });

  async function isBranch(repository: RepositoryPlace, branch: string): Promise<boolean> {
    const { exitCode } = await git(repository, "show-ref", "--verify", "--quiet", "--", branchReference(branch));
    return exitCode < 2 ? exitCode === 0 : failed("git show-ref");
  }

  async function exists(machine: string | null, path: string): Promise<boolean> {
    const [target, link] = await Promise.all([check(machine, "test", "-e", path), check(machine, "test", "-L", path)]);
    if (target.exitCode > 1 || link.exitCode > 1) failed("test");
    return target.exitCode === 0 || link.exitCode === 0;
  }

  async function realRoot(machine: string | null, root: string): Promise<string> {
    const { exitCode, output } = await check(machine, "realpath", root);
    if (exitCode === 0) return withoutLastBreak(output);
    if (await exists(machine, root)) return failed("realpath");
    // Git keeps the real path of a worktree, also after the root of the worktrees is gone.
    const parent = posix.dirname(root);
    return parent === root ? root : posix.join(await realRoot(machine, parent), posix.basename(root));
  }

  async function worktreeList(repository: RepositoryPlace): Promise<string> {
    const { exitCode, output } = await git(repository, "worktree", "list", "--porcelain");
    return exitCode === 0 ? output : failed("git worktree list");
  }

  const caseSetting = async (repository: RepositoryPlace) => (await git(repository, "config", "--type=bool", "core.ignorecase")).output.trim() === "true";

  async function checkBranch(repository: RepositoryPlace, branch: string): Promise<BranchUse> {
    const { exitCode } = await git(repository, "check-ref-format", "--branch", branch);
    if (exitCode !== 0) return { kind: "invalid" };
    const [isFound, listed, setting] = await Promise.all([
      isBranch(repository, branch),
      git(repository, "for-each-ref", "--ignore-case", "--format=%(refname)", "--", branchReference(branch)),
      caseSetting(repository),
    ]);
    if (listed.exitCode !== 0) failed("git for-each-ref");
    const names = listed.output.split("\n");
    // Where the disk ignores case, two names that differ only in case are one branch. Git finds it only while it has a file of its own.
    const ignoresCase = setting || (isFound && !names.includes(branchReference(branch)));
    const reference = inList(names, branchReference(branch), ignoresCase);
    if (!isFound && reference === null) return { kind: "free" };
    const worktreePath = worktreeOf(branch, await worktreeList(repository), ignoresCase);
    const isMissing = worktreePath !== null && !(await exists(repository.machine, worktreePath));
    return { kind: "taken", branch: reference?.slice(branchReference("").length) ?? branch, worktreePath, isMissing };
  }

  async function whatWasLeft({ repository, branch, path }: NewWorktree, { errorOutput }: CommandResult): Promise<Creation> {
    const [leftBranch, leftFolder] = await Promise.all([isBranch(repository, branch), exists(repository.machine, path)]);
    return { kind: "failed", explanation: errorOutput.trim().slice(-longestExplanation), leftBranch, leftFolder };
  }

  // The filters stay on, because git-lfs brings its files with one. An old Git ignores the variables, and it has no hooks with a name.
  async function withoutHooks(repository: RepositoryPlace): Promise<readonly string[] | null> {
    const listed = await git(repository, ...listPrograms).catch(() => null);
    return listed && listed.exitCode < 2 ? ["env", ...variablesOf(namedHooksOff(listed.output)), "git", ...programsOff.flatMap(([key, value]) => ["-c", `${key}=${value}`])] : null;
  }

  return {
    changesSince: changesReader(terminals),
    findBase: async (repository, reference) => {
      const found = await git(repository, "rev-parse", "--verify", "--quiet", "--end-of-options", `${reference}^{commit}`);
      if (found.exitCode === 1) return null;
      const commit = withoutLastBreak(found.output);
      if (found.exitCode !== 0 || !/^[0-9a-f]{40,64}$/.test(commit)) return failed("git rev-parse");
      const shown = await git(repository, "show", "--no-patch", "--no-show-signature", "--format=%ct", commit);
      const seconds = Number(shown.output.trim() || Number.NaN);
      return shown.exitCode === 0 && Number.isInteger(seconds) ? { commit, committedAtMilliseconds: seconds * 1000 } : failed("git show");
    },
    checkBranch,
    findFolder: async (repository, root, name) => {
      const path = `${(await realRoot(repository.machine, root)).replace(/\/$/, "")}/${name}`;
      if (await exists(repository.machine, path)) return { path, use: "taken" };
      const [list, ignoresCase] = await Promise.all([worktreeList(repository), caseSetting(repository)]);
      return { path, use: inList(list.split("\n"), `worktree ${path}`, ignoresCase) === null ? "free" : "missing" };
    },
    create: async (worktree) => {
      const { repository, branch, baseCommit, path } = worktree;
      const gitWithoutHooks = await withoutHooks(repository);
      if (!gitWithoutHooks) return { kind: "failed", explanation: "Git couldn't list the hooks of the repository.", leftBranch: false, leftFolder: false };
      const command = [...gitWithoutHooks, "worktree", "add", "-b", branch, "--", path, baseCommit];
      const result = await terminals.run({ machine: repository.machine, directory: repository.path, command, timeoutSeconds: creationSeconds }).catch(creationWithoutAnswer);
      if ("kind" in result) return result;
      return result.exitCode === 0 ? { kind: "created" } : whatWasLeft(worktree, result).catch((): Creation => ({ kind: "unconfirmed" }));
    },
  };
}
