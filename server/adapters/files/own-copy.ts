import { constants, copyFileSync, lstatSync, renameSync, rmSync } from "node:fs";
import { copyFile, rm } from "node:fs/promises";

// A disk that can share the space of equal files does it, where Node has it. The bot can write in this folder, so a copy never goes through a link that is there.
const howToCopy = constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL;
const withAllInIt = { recursive: true, force: true };

// Each writer has its own unfinished name, because a message can go out while a start still separates the same file.
const ofMessage = ".part";
const ofStart = ".start.part";

export const unfinishedNamesOf = (name: string): readonly string[] => [`${name}${ofMessage}`, `${name}${ofStart}`];

export function isUnfinished(name: string, isFinished: (name: string) => boolean): boolean {
  return [ofMessage, ofStart].some((ending) => name.endsWith(ending) && isFinished(name.slice(0, -ending.length)));
}

export const isShared = (path: string): boolean => lstatSync(path).nlink > 1;

export function copyTo(from: string, to: string): void {
  const unfinished = `${to}${ofMessage}`;
  try {
    rmSync(unfinished, withAllInIt);
    copyFileSync(from, unfinished, howToCopy);
    renameSync(unfinished, to);
  } catch (error) {
    rmSync(unfinished, withAllInIt);
    throw error;
  }
}

// The file becomes a copy of itself. One that got its own copy meanwhile stays.
export async function separate(path: string): Promise<void> {
  const unfinished = `${path}${ofStart}`;
  try {
    await rm(unfinished, withAllInIt);
    await copyFile(path, unfinished, howToCopy);
    if (isShared(path)) renameSync(unfinished, path);
  } finally {
    await rm(unfinished, withAllInIt);
  }
}
