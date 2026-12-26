import type { FileSizes } from "../ports/files.ts";
import { copiedNames } from "./bot-files.ts";

export type { FileSizes };
export type MemoryFile = { readonly name: string } & ({ readonly kind: "sized"; readonly bytes: number } | { readonly kind: "missing" | "unknown" });
export type BotMemory = { readonly files: readonly MemoryFile[]; readonly isLarge: boolean };

// The two files enter each conversation whole, so they count together.
export const largeMemoryBytes = 25 * 1024;

export async function memoryOf(files: FileSizes, folder: string): Promise<BotMemory> {
  const sized = await Promise.all(
    copiedNames.map(async (name): Promise<MemoryFile> => {
      const found = await files.size(folder, `${folder}/${name}`);
      if (found.kind === "sized") return { name, kind: "sized", bytes: found.bytes };
      return { name, kind: found.kind === "notFound" ? "missing" : "unknown" };
    }),
  );
  const whole = sized.reduce((sum, file) => sum + (file.kind === "sized" ? file.bytes : 0), 0);
  return { files: sized, isLarge: whole >= largeMemoryBytes };
}
