import { realpath, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import type { FolderState } from "../../core/ports/folders.ts";

const isMissing = (error: unknown): boolean => error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "ENOTDIR");

async function unlessMissing<Value>(work: Promise<Value>): Promise<Value | null> {
  return work.catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });
}

// Of a folder that doesn't exist, the part that exists still has a real path.
export async function realPathOf(path: string): Promise<string> {
  return (await unlessMissing(realpath(path))) ?? join(await realPathOf(dirname(path)), basename(path));
}

export async function stateOfFolder(path: string): Promise<FolderState> {
  const state = await unlessMissing(stat(path));
  const realPath = await realPathOf(path);
  if (!state) return { realPath, kind: "missing" };
  return { realPath, kind: state.isDirectory() ? "folder" : "notAFolder" };
}
