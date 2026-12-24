export type RepositoryPlace = {
  readonly machine: string | null;
  readonly path: string;
};

export type Base = {
  readonly commit: string;
  readonly committedAtMilliseconds: number;
};

export type NewWorktree = {
  readonly repository: RepositoryPlace;
  readonly branch: string;
  readonly baseCommit: string;
  readonly path: string;
};

export interface Worktrees {
  findBase(repository: RepositoryPlace, reference: string): Promise<Base | null>;
  checkBranch(repository: RepositoryPlace, branch: string): Promise<"free" | "taken" | "invalid">;
  create(worktree: NewWorktree): Promise<void>;
}
