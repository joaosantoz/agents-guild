import { realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { areNested } from "../../core/ports/folders.ts";
import { longestDescription, type NewBot, type NewProject, type Store } from "../../core/ports/store.ts";
import { inTransaction } from "./rows.ts";

const endings = [
  { state: "waiting", becomes: "cancelled", reason: "bot removed" },
  { state: "arrived", becomes: "interrupted", reason: "bot removed" },
  { state: "unconfirmed", becomes: "cancelled", reason: "bot removed, the message may have arrived" },
] as const;

const isTooLong = (description: string): boolean => [...description].length > longestDescription;

function realFolder(folder: string): string | null {
  const isFolder = isAbsolute(folder) && statSync(folder, { throwIfNoEntry: false })?.isDirectory();
  return isFolder ? realpathSync.native(folder) : null;
}

export function createStore(database: DatabaseSync, teamFolder: string, copyDaily: Store["copyDaily"]): Store {
  const exists = (sql: string, ...values: readonly (string | number)[]) => database.prepare(sql).get(...values) !== undefined;
  const insert = (sql: string, ...values: readonly (string | number)[]) => Number(database.prepare(sql).run(...values).lastInsertRowid);
  const isNameTaken = (project: number, name: string, except: number) => exists("select 1 from bot where project = ? and name = ? and id <> ? and removed_ms is null", project, name, except);

  return {
    projects: () => database.prepare("select id, name, card_prefix from project order by id").all().map((row) => ({ id: Number(row["id"]), name: String(row["name"]), cardPrefix: String(row["card_prefix"]) })),

    createProject: ({ name, cardPrefix }: NewProject) =>
      inTransaction(database, () => {
        if (exists("select 1 from project where name = ?", name)) return { kind: "nameTaken" };
        if (exists("select 1 from project where card_prefix = ?", cardPrefix)) return { kind: "cardPrefixTaken" };
        return { kind: "created", id: insert("insert into project (name, card_prefix) values (?, ?)", name, cardPrefix) };
      }),

    bots: (project) =>
      database.prepare("select * from bot where project = ? and removed_ms is null order by id").all(project).map((row) => ({
        id: Number(row["id"]),
        project: Number(row["project"]),
        name: String(row["name"]),
        agent: String(row["agent"]),
        folder: String(row["folder"]),
        description: String(row["description"]),
        isOn: row["is_on"] === 1,
        createdAtMilliseconds: Number(row["created_ms"]),
      })),

    createBot: ({ project, name, agent, folder, description, reusesFolder }: NewBot, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!exists("select 1 from project where id = ?", project)) return { kind: "projectNotFound" };
        if (isNameTaken(project, name, 0)) return { kind: "nameTaken" };
        if (isTooLong(description)) return { kind: "descriptionTooLong" };
        const place = realFolder(folder);
        if (place === null) return { kind: "folderNotFound" };
        if (areNested(place, teamFolder)) return { kind: "folderOfTeam" };
        if (exists("select 1 from bot where folder = ? and removed_ms is null", place)) return { kind: "folderTaken" };
        if (database.prepare("select folder from bot where removed_ms is null").all().some((row) => areNested(place, String(row["folder"])))) return { kind: "folderOverlapsBot" };
        if (!reusesFolder && exists("select 1 from bot where folder = ?", place)) return { kind: "folderOfRemovedBot" };
        return { kind: "created", id: insert("insert into bot (project, name, agent, folder, description, created_ms) values (?, ?, ?, ?, ?, ?)", project, name, agent, place, description, nowMilliseconds) };
      }),

    renameBot: (id, name) =>
      inTransaction(database, () => {
        const bot = database.prepare("select project from bot where id = ? and removed_ms is null").get(id);
        if (!bot) return "notFound";
        if (isNameTaken(Number(bot["project"]), name, id)) return "nameTaken";
        database.prepare("update bot set name = ? where id = ?").run(name, id);
        return "renamed";
      }),

    describeBot: (id, description) => {
      if (isTooLong(description)) return "descriptionTooLong";
      const { changes } = database.prepare("update bot set description = ? where id = ? and removed_ms is null").run(description, id);
      return changes ? "described" : "notFound";
    },

    removeBot: (id, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!exists("select 1 from bot where id = ? and removed_ms is null", id)) return "notFound";
        if (exists("select 1 from delivery where bot = ? and state = 'sending'", id)) return "sending";
        const end = database.prepare("update delivery set state = ?, reason = ?, ended_ms = ? where bot = ? and state = ?");
        endings.forEach(({ state, becomes, reason }) => end.run(becomes, reason, nowMilliseconds, id, state));
        database.prepare("update session set ended_ms = ? where bot = ? and ended_ms is null").run(nowMilliseconds, id);
        database.prepare("update bot set removed_ms = ?, is_on = 0 where id = ?").run(nowMilliseconds, id);
        return "removed";
      }),

    copyDaily,
  };
}
