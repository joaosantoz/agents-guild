import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Files } from "../../core/ports/files.ts";
import type { ImageFiles } from "../../core/ports/images.ts";

const unfinishedEnding = ".part";
const imageId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

async function saveNames(folder: string): Promise<void> {
  const opened = await open(folder, constants.O_RDONLY);
  try {
    await opened.sync();
  } finally {
    await opened.close();
  }
}

export type ImageFilesOptions = {
  // The real path of a private folder that already exists.
  readonly folder: string;
  readonly files: Files;
  readonly longest: number;
};

export function createImageFiles({ folder, files, longest }: ImageFilesOptions): ImageFiles {
  const pathOf = (id: string): string => {
    if (!imageId.test(id)) throw new Error("This isn't the identifier of an image");
    return join(folder, id);
  };
  const unfinishedPathOf = (id: string) => `${pathOf(id)}${unfinishedEnding}`;
  const namesIn = async () => (await readdir(folder, { withFileTypes: true })).filter((entry) => entry.isFile()).map(({ name }) => name);

  return {
    sha256Of: (bytes) => createHash("sha256").update(bytes).digest("hex"),
    writeUnfinished: async (id, bytes) => {
      await rm(unfinishedPathOf(id), { force: true });
      const file = await open(unfinishedPathOf(id), "wx", 0o600);
      try {
        await file.writeFile(bytes);
        await file.sync();
      } finally {
        await file.close();
      }
      await saveNames(folder);
    },
    finish: async (id) => {
      await rename(unfinishedPathOf(id), pathOf(id));
      await saveNames(folder);
    },
    removeUnfinished: (id) => rm(unfinishedPathOf(id), { force: true }),
    readUnfinished: (id) => files.read(folder, unfinishedPathOf(id), () => longest),
    unfinished: async () => (await namesIn()).filter((name) => name.endsWith(unfinishedEnding)).map((name) => name.slice(0, -unfinishedEnding.length)).filter((id) => imageId.test(id)),
    finished: async () => (await namesIn()).filter((name) => imageId.test(name)),
    has: async (id) => (await lstat(pathOf(id)).catch(() => null))?.isFile() ?? false,
    read: (id) => files.read(folder, pathOf(id), () => longest),
    remove: async (id) => {
      await rm(unfinishedPathOf(id), { force: true });
      await rm(pathOf(id), { force: true });
      await saveNames(folder);
    },
  };
}
