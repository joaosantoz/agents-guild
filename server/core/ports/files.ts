export type FileProblem = "notInFolder" | "notFound" | "notAFile" | "tooLarge" | "unreadable" | "changed" | "folderGone" | "busy";

// The path is the real one, after every link.
export type ReadFile<Refusal extends string = never> = { readonly kind: "read"; readonly path: string; readonly bytes: Uint8Array } | { readonly kind: FileProblem | Refusal };

export type SizedFile = { readonly kind: "sized"; readonly bytes: number } | { readonly kind: FileProblem };

export interface FileSizes {
  // The size of a file that "read" would open, without reading it.
  size(folder: string, path: string): Promise<SizedFile>;
}

export interface Files {
  // The folder is the real path that was saved with the bot, and the path has no `..`. The first bytes of the file decide how many are read.
  // The real path is given to refusalOf before the file is opened.
  read<Refusal extends string = never>(folder: string, path: string, longestOf: (start: Uint8Array) => number, refusalOf?: (realPath: string) => Refusal | null): Promise<ReadFile<Refusal>>;
}
