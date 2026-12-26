// "unknown" is a file that can't be measured, such as one that a link takes out of the folder.
export type MemoryFileView = { readonly name: string } & ({ readonly kind: "sized"; readonly bytes: number } | { readonly kind: "missing" | "unknown" });

export type BotMemoryAnswer = { readonly files: readonly MemoryFileView[]; readonly isLarge: boolean };
