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

type Waiting = { readonly path: string; readonly answer: (digest: string | null) => void };

export function createFolders(digest = digestOfFile, waitAtMost = longestReading): Folders {
  const waiting = new Set<Waiting>();
  const readings = new Map<string, Promise<string | null>>();

  function start(path: string): Promise<string | null> {
    const reading = digest(path).catch(() => null);
    readings.set(path, reading);
    void reading.then(() => {
      readings.delete(path);
      begin();
    });
    return reading;
  }

  function begin(): void {
    waiting.forEach((one) => {
      const reading = readings.get(one.path) ?? (readings.size < mostReadings ? start(one.path) : null);
      if (!reading) return;
      waiting.delete(one);
      void reading.then(one.answer);
    });
  }

  return {
    digestOf: async (folder, name) => {
      const { promise, resolve } = Promise.withResolvers<string | null>();
      const one = { path: join(folder, name), answer: resolve };
      const timer = setTimeout(() => resolve(null), waitAtMost);
      waiting.add(one);
      begin();
      return promise.finally(() => {
        clearTimeout(timer);
        waiting.delete(one);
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
