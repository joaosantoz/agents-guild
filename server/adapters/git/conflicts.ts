import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import type { BranchInWork, ConflictReader } from "../../core/ports/conflicts.ts";
import { programsOff, type Setting, variablesOf } from "./settings.ts";

export type ConflictReaderOptions = { readonly environment: NodeJS.ProcessEnv; readonly folder: string; readonly limitMilliseconds?: number };

type Ended = { readonly code: number; readonly output: string };

const longestCall = 10_000;
const mostOutput = 4 * 1024 * 1024;
const wholeCommit = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const branchStart = "refs/heads/";

function branchIn(block: string): BranchInWork | null {
  const fields = new Map(block.split("\0").map((line) => [line.split(" ", 1)[0] ?? "", line.slice(line.indexOf(" ") + 1)] as const));
  const [branch = "", commit = ""] = [fields.get("branch"), fields.get("HEAD")];
  return branch.startsWith(branchStart) && wholeCommit.test(commit) && !fields.has("prunable") ? { branch: branch.slice(branchStart.length), commit } : null;
}

// With "renormalize", a merge runs the filters of the configuration.
const filtersOff: Setting = ["merge.renormalize", "false"];

export function createConflictReader({ environment, folder, limitMilliseconds = longestCall }: ConflictReaderOptions): ConflictReader {
  const given = Object.fromEntries(Object.entries(environment).filter(([name]) => !name.startsWith("GIT_")));

  // "nice" becomes git, so the end of the time ends git itself.
  const git = (repository: string, words: readonly string[], variables: readonly string[] = []) =>
    new Promise<Ended>((resolve, reject) => {
      const own = Object.fromEntries(["GIT_OPTIONAL_LOCKS=0", "GIT_NO_LAZY_FETCH=1", ...variables].map((variable) => [variable.slice(0, variable.indexOf("=")), variable.slice(variable.indexOf("=") + 1)]));
      execFile("nice", ["-n", "10", "git", "-C", repository, ...words], { cwd: "/", env: { ...given, ...own }, timeout: limitMilliseconds, killSignal: "SIGKILL", maxBuffer: mostOutput }, (error, output) => {
        if (!error) return resolve({ code: 0, output });
        return typeof error.code === "number" && !error.killed ? resolve({ code: error.code, output }) : reject(new Error(`git ${words[0]} didn't end`));
      });
    });

  async function read(repository: string, ...words: readonly string[]): Promise<string> {
    const { code, output } = await git(repository, words, variablesOf(programsOff));
    if (code !== 0) throw new Error(`git ${words[0]} failed`);
    return output;
  }

  // A merge driver is a program of the configuration. In its place, "true" joins the file without a conflict.
  async function driversOff(repository: string): Promise<readonly Setting[]> {
    const { code, output } = await git(repository, ["config", "--null", "--name-only", "--get-regexp", "^merge\\..*\\.driver$"]);
    if (code > 1) throw new Error("git config failed");
    return output.split("\0").filter(Boolean).map((name) => [name, "true"]);
  }

  return {
    branchesOf: async (repository, base) => {
      if (!existsSync(repository)) return null;
      const main = (await read(repository, "rev-parse", "--verify", "--quiet", "--end-of-options", `${base}^{commit}`)).trim();
      if (!wholeCommit.test(main)) throw new Error("git rev-parse failed");
      const listed = await read(repository, "worktree", "list", "--porcelain", "-z");
      return { main, branches: listed.split("\0\0").flatMap((block) => branchIn(block) ?? []) };
    },

    // The trees and the files that git joins are new objects, so they go to a folder that isn't of the repository.
    filesInConflict: async (repository, one, other) => {
      if (![one, other].every((commit) => wholeCommit.test(commit))) throw new Error("not a commit");
      await mkdir(folder, { recursive: true, mode: 0o700 });
      const objects = (await read(repository, "rev-parse", "--path-format=absolute", "--git-path", "objects")).replace(/\n$/, "");
      const variables = [...variablesOf([...programsOff, filtersOff, ...(await driversOff(repository))]), `GIT_OBJECT_DIRECTORY=${folder}`, `GIT_ALTERNATE_OBJECT_DIRECTORIES=${JSON.stringify(objects)}`];
      const { code, output } = await git(repository, ["merge-tree", "--write-tree", "-z", "--name-only", "--no-messages", one, other], variables);
      const [tree = "", ...files] = output.split("\0");
      // It also ends with 1 when it can't read a commit, and then there is no tree.
      if (code > 1 || !wholeCommit.test(tree)) throw new Error("git merge-tree failed");
      return code === 0 ? [] : [...new Set(files.filter(Boolean))];
    },

    clean: () => rm(folder, { recursive: true, force: true }),
  };
}
