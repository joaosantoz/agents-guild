import { realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Folders } from "../../core/ports/folders.ts";

const codeOf = (error: unknown) => (error instanceof Error && "code" in error ? error.code : null);
const missing: readonly unknown[] = ["ENOENT", "ENOTDIR"];

export function createFolders(): Folders {
  return {
    realPath: (folder) =>
      realpath(folder).catch((error: unknown) => {
        if (missing.includes(codeOf(error))) return null;
        throw error;
      }),
    createFile: async (folder, name, text) => {
      try {
        await writeFile(join(folder, name), text, { flag: "wx" });
        return "created";
      } catch (error) {
        if (codeOf(error) === "EEXIST") return "alreadyExists";
        throw error;
      }
    },
  };
}
