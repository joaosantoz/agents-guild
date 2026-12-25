export type FileProblem = "notInFolder" | "notFound" | "notAFile" | "tooLarge" | "unreadable" | "changed" | "folderGone" | "busy";

export type ReadFile = { readonly kind: "read"; readonly bytes: Uint8Array } | { readonly kind: FileProblem };

export interface Files {
  // The folder is the real path that was saved with the bot, and the path has no `..`. The first bytes of the file decide how many are read.
  read(folder: string, path: string, longestOf: (start: Uint8Array) => number): Promise<ReadFile>;
}
