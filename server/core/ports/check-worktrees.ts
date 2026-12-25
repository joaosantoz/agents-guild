export type WorktreePlace = { readonly folder: string; readonly identity: string };

export interface RepositoryLinks {
  // It rejects when git fails or takes too long. Both folders are real paths.
  areOfTheSame(repository: string, worktree: string): Promise<boolean>;
}
