import { constants, lstatSync, renameSync } from "node:fs";
import { copyFile, rm } from "node:fs/promises";
import { unfinishedCopy } from "../../core/ports/images.ts";

// A disk that can share the space of equal files does it, where Node has it. The bot can write in this folder, so a copy never goes through a link that is there.
const howToCopy = constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL;
const withAllInIt = { recursive: true, force: true };

export const unfinishedNamesOf = (name: string): readonly string[] => Object.values(unfinishedCopy).map((ending) => `${name}${ending}`);

export function isUnfinished(name: string, isFinished: (name: string) => boolean): boolean {
  return Object.values(unfinishedCopy).some((ending) => name.endsWith(ending) && isFinished(name.slice(0, -ending.length)));
}

export const isShared = (path: string): boolean => lstatSync(path).nlink > 1;

// The file becomes a copy of itself. One that got its own copy meanwhile stays.
export async function separate(path: string): Promise<void> {
  const unfinished = `${path}${unfinishedCopy.ofStart}`;
  try {
    await rm(unfinished, withAllInIt);
    await copyFile(path, unfinished, howToCopy);
    if (isShared(path)) renameSync(unfinished, path);
  } finally {
    await rm(unfinished, withAllInIt);
  }
}
