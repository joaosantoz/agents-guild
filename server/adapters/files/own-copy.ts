import { constants, copyFileSync, lstatSync, renameSync, rmSync } from "node:fs";
import { copyFile, rm } from "node:fs/promises";

// A disk that can share the space of equal files does it, where Node has it.
const howToCopy = constants.COPYFILE_FICLONE;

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
    copyFileSync(from, unfinished, howToCopy);
    renameSync(unfinished, to);
  } catch (error) {
    rmSync(unfinished, { force: true });
    throw error;
  }
}

// The file becomes a copy of itself. One that got its own copy meanwhile stays.
export async function separate(path: string): Promise<void> {
  const unfinished = `${path}${ofStart}`;
  try {
    await copyFile(path, unfinished, howToCopy);
    if (isShared(path)) renameSync(unfinished, path);
  } finally {
    await rm(unfinished, { force: true });
  }
}
