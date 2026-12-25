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

async function bytesOfFile(path: string): Promise<Buffer | null> {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    if (!(await file.stat()).isFile()) return null;
    const bytes = Buffer.alloc(longestFile + 1);
    let length = 0;
    while (length <= longestFile) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length);
      if (bytesRead === 0) return bytes.subarray(0, length);
      length += bytesRead;
    }
    return null;
  } finally {
    await file.close();
  }
}

type Reading = (path: string) => Promise<string | null>;
type Waiting = { readonly key: string; readonly start: () => Promise<string | null>; readonly answer: (read: string | null) => void };

const digestOfFile: Reading = async (path) => {
  const bytes = await bytesOfFile(path);
  return bytes && createHash("sha256").update(bytes).digest("hex");
};
const textOfFile: Reading = async (path) => (await bytesOfFile(path))?.toString("utf8") ?? null;

export function createFolders(digest = digestOfFile, waitAtMost = longestReading): Folders {
  const waiting = new Set<Waiting>();
  const readings = new Map<string, Promise<string | null>>();

  function start({ key, start: read }: Waiting): Promise<string | null> {
    const reading = read().catch(() => null);
    readings.set(key, reading);
    void reading.then(() => {
      readings.delete(key);
      begin();
    });
    return reading;
  }

  function begin(): void {
    waiting.forEach((one) => {
      const reading = readings.get(one.key) ?? (readings.size < mostReadings ? start(one) : null);
      if (!reading) return;
      waiting.delete(one);
      void reading.then(one.answer);
    });
  }

  const reader = (kind: string, read: Reading) => async (folder: string, name: string): Promise<string | null> => {
    const { promise, resolve } = Promise.withResolvers<string | null>();
    const path = join(folder, name);
    const one = { key: `${kind} ${path}`, start: () => read(path), answer: resolve };
    const timer = setTimeout(() => resolve(null), waitAtMost);
    waiting.add(one);
    begin();
    return promise.finally(() => {
      clearTimeout(timer);
      waiting.delete(one);
    });
  };

  return {
    digestOf: reader("digest", digest),
    textOf: reader("text", textOfFile),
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
