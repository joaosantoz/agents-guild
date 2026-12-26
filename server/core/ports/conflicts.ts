export type BranchInWork = { readonly branch: string; readonly commit: string };

// `main` is the commit of the branch where a task starts, as this computer knows it now.
export type BranchesOfRepository = { readonly main: string; readonly branches: readonly BranchInWork[] };

// It only reads the repository, and sees only what is in a commit. Each call rejects when git fails or takes too long.
export interface ConflictReader {
  // Null when this computer doesn't have the folder.
  branchesOf(repository: string, base: string): Promise<BranchesOfRepository | null>;
  filesInConflict(repository: string, one: string, other: string): Promise<readonly string[]>;
  // Deletes what the comparisons wrote in their own folder.
  clean(): Promise<void>;
}
