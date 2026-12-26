export type RepositoryPlace = {
  readonly machine: string | null;
  readonly path: string;
};

export type Base = {
  readonly commit: string;
  readonly committedAtMilliseconds: number;
};

// `branch` is the name of the one that exists. It can differ from the asked one in upper and lower case.
export type BranchUse = { readonly kind: "free" } | { readonly kind: "invalid" } | { readonly kind: "taken"; readonly branch: string; readonly worktreePath: string | null };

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

export type FileChange = {
  readonly path: string;
  readonly previousPath: string | null;
  readonly kind: "added" | "modified" | "removed" | "renamed" | "typeChanged" | "unverified";
  readonly lines: { readonly added: number; readonly removed: number } | "binary" | "notCounted";
};

export type Changes =
  | { readonly kind: "changes"; readonly files: readonly FileChange[]; readonly leftOut: number }
  | { readonly kind: "unknownBase" }
  | { readonly kind: "noWorktree" };

export interface Worktrees {
  findBase(repository: RepositoryPlace, reference: string): Promise<Base | null>;
  checkBranch(repository: RepositoryPlace, branch: string): Promise<BranchUse>;
  findFolder(machine: string | null, root: string, name: string): Promise<Folder>;
  create(worktree: NewWorktree): Promise<Creation>;
  changesSince(machine: string | null, directory: string, baseCommit: string): Promise<Changes>;
}
