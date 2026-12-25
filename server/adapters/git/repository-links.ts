import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { promisify } from "node:util";
import type { RepositoryLinks } from "../../core/ports/check-worktrees.ts";

const run = promisify(execFile);
const longestCall = 10_000;
const mostOutput = 4 * 1024 * 1024;
const quiet = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null"];

function realPath(path: string): string | null {
  try {
    return realpathSync.native(path);
  } catch {
    return null;
  }
}

export function createRepositoryLinks({ environment, limitMilliseconds = longestCall }: { readonly environment: NodeJS.ProcessEnv; readonly limitMilliseconds?: number }): RepositoryLinks {
  const env = Object.fromEntries(Object.entries(environment).filter(([name]) => !name.startsWith("GIT_")));

  async function git(folder: string, ...words: readonly string[]): Promise<string> {
    const { stdout } = await run("git", ["-C", folder, ...quiet, ...words], { cwd: "/", env, timeout: limitMilliseconds, killSignal: "SIGKILL", maxBuffer: mostOutput });
    return stdout;
  }

  async function linkOf(folder: string): Promise<{ readonly top: string | null; readonly common: string | null }> {
    const [top = "", common = ""] = (await git(folder, "rev-parse", "--path-format=absolute", "--show-toplevel", "--git-common-dir")).split("\n");
    return { top: realPath(top), common: realPath(common) };
  }

  async function isListed(repository: string, worktree: string): Promise<boolean> {
    const lines = (await git(repository, "worktree", "list", "--porcelain")).split("\n").filter((line) => line.startsWith("worktree "));
    return lines.some((line) => realPath(line.slice("worktree ".length)) === worktree);
  }

  return {
    areOfTheSame: async (repository, worktree) => {
      const [listed, one, other] = await Promise.all([isListed(repository, worktree), linkOf(repository), linkOf(worktree)]);
      return listed && one.top === repository && other.top === worktree && one.common !== null && one.common === other.common;
    },
  };
}
