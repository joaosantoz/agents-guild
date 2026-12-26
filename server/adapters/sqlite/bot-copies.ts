import { randomUUID } from "node:crypto";
import { readdirSync, rmSync } from "node:fs";
import { mkdir, open, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import type { BotCopies, CopiedBot } from "../../core/ports/bot-copies.ts";
import { entryAt, TeamDatabaseError } from "./files.ts";

const unfinishedName = /^copying-bots-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

const folderOf = (copies: string, day: string): string => join(copies, `bots-${day}`);

export const removeUnfinishedBotCopies = (copies: string): void =>
  readdirSync(copies, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && unfinishedName.test(entry.name))
    .forEach(({ name }) => rmSync(join(copies, name), { recursive: true }));

// A file or a link with this name isn't of the server, and stays.
export function removeBotCopy(copies: string, day: string): void {
  const folder = folderOf(copies, day);
  if (entryAt(folder)?.isDirectory()) rmSync(folder, { recursive: true });
}

async function saveFile(path: string, content: Uint8Array | string): Promise<void> {
  const file = await open(path, "wx", 0o600);
  try {
    await file.writeFile(content);
    await file.sync();
  } finally {
    await file.close();
  }
}

async function saveNames(folder: string): Promise<void> {
  const descriptor = await open(folder, "r");
  try {
    await descriptor.sync();
  } finally {
    await descriptor.close();
  }
}

async function saveBot(folder: string, { files }: CopiedBot): Promise<void> {
  await mkdir(folder, { mode: 0o700 });
  for (const file of files) if ("bytes" in file) await saveFile(join(folder, file.name), file.bytes);
  await saveNames(folder);
}

const listOf = (day: string, bots: readonly CopiedBot[]): string =>
  `${JSON.stringify({ day, bots: bots.map(({ id, name, folder, files }) => ({ bot: id, name, folder, files: files.map((file) => ("bytes" in file ? { name: file.name, bytes: file.bytes.length } : file)) })) }, null, 2)}\n`;

export function createBotCopies(copies: string): BotCopies {
  return {
    stateOf: (day) => {
      if (!entryAt(join(copies, `team-${day}.db`))?.isFile()) return "waitsForDatabase";
      const entry = entryAt(folderOf(copies, day));
      if (entry && !entry.isDirectory()) throw new TeamDatabaseError("copy", `${folderOf(copies, day)} isn't a folder`);
      return entry ? "made" : "missing";
    },

    save: async (day, bots) => {
      const unfinished = join(copies, `copying-bots-${randomUUID()}`);
      try {
        await mkdir(unfinished, { mode: 0o700 });
        for (const bot of bots) await saveBot(join(unfinished, String(bot.id)), bot);
        await saveFile(join(unfinished, "list.json"), listOf(day, bots));
        await saveNames(unfinished);
        await rename(unfinished, folderOf(copies, day));
        await saveNames(copies);
      } finally {
        await rm(unfinished, { recursive: true, force: true });
      }
    },
  };
}
