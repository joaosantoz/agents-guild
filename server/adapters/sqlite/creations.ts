import { realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { areNested, isUnreachable } from "../../core/ports/folders.ts";
import type { Moving } from "../../core/ports/bot-folders.ts";
import { isValidName, normalName } from "../../core/ports/names.ts";
import type { Store } from "../../core/ports/store.ts";
import { isTooLong } from "./team-changes.ts";

export type Creations = Pick<Store, "createProject" | "createBot">;

// Without a real path for a folder that isn't there or that can't be reached.
function realFolder(folder: string): string | null {
  try {
    const isFolder = isAbsolute(folder) && statSync(folder, { throwIfNoEntry: false })?.isDirectory();
    return isFolder ? realpathSync.native(folder) : null;
  } catch (error) {
    if (isUnreachable(error)) return null;
    throw error;
  }
}

type FolderFound = { readonly kind: "possible"; readonly folder: string } | { readonly kind: "folderNotFound" | "folderOfTeam" | "folderTaken" | "folderOverlapsBot" | "folderOfRemovedBot" };

// The rules of a new bot, and of the bots that change their folders together. Of these, only the new folders count.
export function folderFor(database: DatabaseSync, teamFolder: string, { folder, reusesFolder, bot = 0, together = [] }: { readonly folder: string; readonly reusesFolder: boolean; readonly bot?: number; readonly together?: readonly Moving[] }): FolderFound {
  const place = realFolder(folder);
  if (place === null) return { kind: "folderNotFound" };
  if (areNested(place, teamFolder)) return { kind: "folderOfTeam" };
  const others = database.prepare("select id, folder, removed_ms from bot where id <> ?").all(bot);
  const present = others.filter((other) => other["removed_ms"] === null).map((other) => together.find((moving) => moving.bot === other["id"])?.folder ?? String(other["folder"]));
  if (present.includes(place)) return { kind: "folderTaken" };
  if (present.some((other) => areNested(place, other))) return { kind: "folderOverlapsBot" };
  if (!reusesFolder && others.some((other) => other["removed_ms"] !== null && other["folder"] === place)) return { kind: "folderOfRemovedBot" };
  return { kind: "possible", folder: place };
}

// Without a transaction of its own, so that several can be saved in the same one.
export function createCreations(database: DatabaseSync, teamFolder: string, isUserName: (name: string) => boolean): Creations {
  const exists = (sql: string, ...values: readonly (string | number)[]) => database.prepare(sql).get(...values) !== undefined;
  const insert = (sql: string, ...values: readonly (string | number | null)[]) => Number(database.prepare(sql).run(...values).lastInsertRowid);

  return {
    createProject: ({ name, cardPrefix }) => {
      if (exists("select 1 from project where name = ?", name)) return { kind: "nameTaken" };
      if (exists("select 1 from project where card_prefix = ?", cardPrefix)) return { kind: "cardPrefixTaken" };
      return { kind: "created", id: insert("insert into project (name, card_prefix) values (?, ?)", name, cardPrefix) };
    },

    createBot: ({ project, name: givenName, agent, folder, description, reusesFolder, class: chosenClass, color }, nowMilliseconds) => {
      const name = normalName(givenName);
      if (!exists("select 1 from project where id = ?", project)) return { kind: "projectNotFound" };
      if (!isValidName(name)) return { kind: "invalidName" };
      if (isUserName(name)) return { kind: "nameOfUser" };
      if (exists("select 1 from bot where project = ? and name = ? and removed_ms is null", project, name)) return { kind: "nameTaken" };
      if (isTooLong(description)) return { kind: "descriptionTooLong" };
      const found = folderFor(database, teamFolder, { folder, reusesFolder });
      if (found.kind !== "possible") return found;
      return { kind: "created", id: insert("insert into bot (project, name, agent, folder, description, created_ms, class, color) values (?, ?, ?, ?, ?, ?, ?, ?)", project, name, agent, found.folder, description, nowMilliseconds, chosenClass ?? null, color ?? null) };
    },
  };
}
