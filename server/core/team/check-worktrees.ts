import type { CheckRunner } from "../ports/checks.ts";
import type { RepositoryLinks, WorktreePlace } from "../ports/check-worktrees.ts";
import { areNested } from "../ports/folders.ts";
import { pathIn } from "./card-checks.ts";

export type WorktreeRefusal = { readonly kind: "badPath" | "worktreeNotFound" | "notAWorktree" | "worktreeOfOtherBot" | "worktreeWithTeamData" };

// `own` is the folder of the bot itself, which counts as no worktree.
export type FoundWorktree = { readonly kind: "own" } | ({ readonly kind: "worktree" } & WorktreePlace) | WorktreeRefusal;

export type CheckWorktreesOptions = {
  readonly links: RepositoryLinks;
  readonly runner: Pick<CheckRunner, "identityOf">;
  readonly botFolders: () => readonly string[];
  readonly teamFolder: string;
  readonly onError: (error: unknown) => void;
};

export type CheckWorktrees = ReturnType<typeof createCheckWorktrees>;

const longestPath = 4096;
const isPlain = (path: string): boolean => path.startsWith("/") && path.length <= longestPath && !/[\p{C}\p{Zl}\p{Zp}]/u.test(path);
const contains = (folder: string, other: string): boolean => other === folder || other.startsWith(`${folder}/`);

export function createCheckWorktrees({ links, runner, botFolders, teamFolder, onError }: CheckWorktreesOptions) {
  const realPathOf = (folder: string) => pathIn(runner.identityOf(folder) ?? ` ${folder}`);

  return {
    // `repository` is the folder that the user confirmed.
    find: async (repository: string, path: string): Promise<FoundWorktree> => {
      if (!isPlain(path)) return { kind: "badPath" };
      const identity = runner.identityOf(path);
      if (identity === null) return { kind: "worktreeNotFound" };
      const folder = pathIn(identity);
      if (!isPlain(folder)) return { kind: "badPath" };
      if (folder === repository) return { kind: "own" };
      if (areNested(folder, realPathOf(teamFolder))) return { kind: "worktreeWithTeamData" };
      if (botFolders().map(realPathOf).some((other) => other !== repository && contains(folder, other))) return { kind: "worktreeOfOtherBot" };
      const isOfTheRepository = await links.areOfTheSame(repository, folder).catch((error: unknown) => {
        onError(error);
        return false;
      });
      return isOfTheRepository && runner.identityOf(folder) === identity ? { kind: "worktree", folder, identity } : { kind: "notAWorktree" };
    },
  };
}
