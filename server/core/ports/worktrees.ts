export type RepositoryPlace = {
  readonly machine: string | null;
  readonly path: string;
};

export type Base = {
  readonly commit: string;
  readonly committedAtMilliseconds: number;
};

export type BranchUse = { readonly kind: "free" } | { readonly kind: "invalid" } | { readonly kind: "taken"; readonly worktreePath: string | null };

export type Folder = {
  readonly path: string;
  readonly isTaken: boolean;
};

export type NewWorktree = {
  readonly repository: RepositoryPlace;
  readonly branch: string;
  readonly baseCommit: string;
  readonly path: string;
};

export type Creation =
  | { readonly kind: "created" }
  | { readonly kind: "failed"; readonly explanation: string; readonly leftBranch: boolean; readonly leftFolder: boolean }
  | { readonly kind: "unconfirmed" };

export interface Worktrees {
  findBase(repository: RepositoryPlace, reference: string): Promise<Base | null>;
  checkBranch(repository: RepositoryPlace, branch: string): Promise<BranchUse>;
  findFolder(machine: string | null, root: string, name: string): Promise<Folder>;
  create(worktree: NewWorktree): Promise<Creation>;
}
