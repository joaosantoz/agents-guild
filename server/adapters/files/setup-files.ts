import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { type FileHandle, lstat, open } from "node:fs/promises";
import type { SetupBytes, SetupFiles } from "../../core/ports/team-setup.ts";
import { stateOfFolder } from "./folder-states.ts";

const codeOf = (error: unknown): string => String(error instanceof Error && "code" in error ? error.code : "unknown error");
const isLink = async (path: string): Promise<boolean> => (await lstat(path).catch(() => null))?.isSymbolicLink() ?? false;

// One byte more than the limit is enough to know that the file is too large, also when it grows during the reading.
async function bytesIn(file: FileHandle, largest: number): Promise<SetupBytes> {
  const state = await file.stat();
  if (!state.isFile()) return { kind: "notAFile" };
  if (state.size > largest) return { kind: "tooLarge" };
  const bytes = Buffer.alloc(largest + 1);
  let length = 0;
  while (length <= largest) {
    const { bytesRead } = await file.read(bytes, length, bytes.length - length);
    const found = bytes.subarray(0, length);
    if (bytesRead === 0) return { kind: "read", bytes: found, digest: createHash("sha256").update(found).digest("hex") };
    length += bytesRead;
  }
  return { kind: "tooLarge" };
}

async function read(path: string, largest: number): Promise<SetupBytes> {
  try {
    // Without O_NONBLOCK, a named pipe in the place of the file would hold the request.
    const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
    return await bytesIn(file, largest).finally(() => file.close());
  } catch (error) {
    const code = codeOf(error);
    if (code !== "ENOENT") return { kind: "unreadable", code };
    return { kind: (await isLink(path)) ? "brokenLink" : "missing" };
  }
}

export const createSetupFiles = (): SetupFiles => ({ read, stateOf: (folder) => stateOfFolder(folder).catch(() => ({ realPath: folder, kind: "unreadable" })) });
