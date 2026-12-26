import { realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { areNested } from "../../core/ports/folders.ts";
import { isValidName, normalName } from "../../core/ports/names.ts";
import type { Store } from "../../core/ports/store.ts";
import { isTooLong } from "./team-changes.ts";

export type Creations = Pick<Store, "createProject" | "createBot">;

function realFolder(folder: string): string | null {
  const isFolder = isAbsolute(folder) && statSync(folder, { throwIfNoEntry: false })?.isDirectory();
  return isFolder ? realpathSync.native(folder) : null;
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
      const place = realFolder(folder);
      if (place === null) return { kind: "folderNotFound" };
      if (areNested(place, teamFolder)) return { kind: "folderOfTeam" };
      if (exists("select 1 from bot where folder = ? and removed_ms is null", place)) return { kind: "folderTaken" };
      if (database.prepare("select folder from bot where removed_ms is null").all().some((row) => areNested(place, String(row["folder"])))) return { kind: "folderOverlapsBot" };
      if (!reusesFolder && exists("select 1 from bot where folder = ?", place)) return { kind: "folderOfRemovedBot" };
      return { kind: "created", id: insert("insert into bot (project, name, agent, folder, description, created_ms, class, color) values (?, ?, ?, ?, ?, ?, ?, ?)", project, name, agent, place, description, nowMilliseconds, chosenClass ?? null, color ?? null) };
    },
  };
}
