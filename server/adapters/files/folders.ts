import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Folders } from "../../core/ports/folders.ts";

const codeOf = (error: unknown) => (error instanceof Error && "code" in error ? error.code : null);
const missing: readonly unknown[] = ["ENOENT", "ENOTDIR"];

const longestFile = 1024 * 1024;
const longestReading = 2000;
const mostReadings = 2;

async function digestOfFile(path: string): Promise<string | null> {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) return null;
    const bytes = Buffer.alloc(longestFile + 1);
    let length = 0;
    while (length <= longestFile) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length);
      if (bytesRead === 0) return createHash("sha256").update(bytes.subarray(0, length)).digest("hex");
      length += bytesRead;
    }
    return null;
  } finally {
    await file.close();
  }
}

export function createFolders(digest = digestOfFile, waitAtMost = longestReading): Folders {
  const waiting = new Set<() => void>();
  let readings = 0;

  function begin(): void {
    const [next] = waiting;
    if (!next || readings >= mostReadings) return;
    waiting.delete(next);
    readings += 1;
    next();
  }

  function end(): void {
    readings -= 1;
    begin();
  }

  return {
    digestOf: async (folder, name) => {
      const answer = Promise.withResolvers<string | null>();
      const read = () => void digest(join(folder, name)).then(answer.resolve, () => answer.resolve(null)).finally(end);
      const timer = setTimeout(() => answer.resolve(null), waitAtMost);
      waiting.add(read);
      begin();
      return answer.promise.finally(() => {
        clearTimeout(timer);
        waiting.delete(read);
      });
    },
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
