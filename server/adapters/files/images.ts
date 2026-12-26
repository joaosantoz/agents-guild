import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Files } from "../../core/ports/files.ts";
import { endingOf, fileEndings, type ImageFiles, type ImageOfBot } from "../../core/ports/images.ts";
import { isShared, isUnfinished, separate, unfinishedNamesOf } from "./own-copy.ts";

const unfinishedEnding = ".part";
const imageId = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const endings = [...Object.values(endingOf), ...fileEndings.map((ending) => `.${ending}`)];

function idIn(name: string): string | null {
  const ending = endings.find((one) => name.endsWith(one));
  const id = ending ? name.slice(0, -ending.length) : "";
  return imageId.test(id) ? id : null;
}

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
  // It has one folder for each bot, with the images that it received.
  readonly ofBots: string;
  readonly files: Files;
  readonly longest: number;
};

export function createImageFiles({ folder, ofBots, files, longest }: ImageFilesOptions): ImageFiles {
  const pathOf = (id: string): string => {
    if (!imageId.test(id)) throw new Error("This isn't the identifier of an image");
    return join(folder, id);
  };
  const unfinishedPathOf = (id: string) => `${pathOf(id)}${unfinishedEnding}`;
  const namesIn = async () => (await readdir(folder, { withFileTypes: true })).filter((entry) => entry.isFile()).map(({ name }) => name);

  const foldersOfBots = async () => (await readdir(ofBots, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map(({ name }) => join(ofBots, name));

  async function filesOfBots(): Promise<readonly { readonly name: string; readonly path: string }[]> {
    const found = await Promise.all((await foldersOfBots()).map(async (bot) => (await readdir(bot, { withFileTypes: true })).filter((entry) => entry.isFile()).map(({ name }) => ({ name, path: join(bot, name) }))));
    return found.flat();
  }

  async function removeFromBots(id: string): Promise<void> {
    const names = new Set(endings.map((ending) => `${id}${ending}`).flatMap((name) => [name, ...unfinishedNamesOf(name)]));
    for (const bot of await foldersOfBots()) {
      for (const name of (await readdir(bot)).filter((one) => names.has(one.toLowerCase()))) await rm(join(bot, name), { recursive: true, force: true });
    }
  }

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
    removeUnfinishedOfBots: async () => {
      const unfinished = (await filesOfBots()).filter(({ name }) => isUnfinished(name, (finished) => idIn(finished) !== null));
      for (const { path } of unfinished) await rm(path, { force: true });
    },
    sharedWithBots: async () =>
      (await filesOfBots()).flatMap(({ name, path }): readonly ImageOfBot[] => {
        const id = idIn(name);
        return id !== null && isShared(path) ? [{ id, path }] : [];
      }),
    separate: async ({ path }) => {
      if (await lstat(path).catch(() => null)) await separate(path);
    },
    // The saved one is the last, because the next start looks at it to try again.
    remove: async (id) => {
      pathOf(id);
      await removeFromBots(id);
      await rm(unfinishedPathOf(id), { force: true });
      await rm(pathOf(id), { force: true });
      await saveNames(folder);
    },
  };
}
