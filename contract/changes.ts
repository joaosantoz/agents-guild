export type ChangedFile = {
  readonly path: string;
  readonly previousPath: string | null;
  readonly kind: "added" | "modified" | "removed" | "renamed" | "typeChanged" | "unverified";
  readonly lines: { readonly added: number; readonly removed: number } | "binary" | "notCounted";
};

export type ChangesAnswer =
  | { readonly kind: "changes"; readonly files: readonly ChangedFile[]; readonly leftOut: number }
  | { readonly kind: "unknownBase" }
  | { readonly kind: "noWorktree" };
