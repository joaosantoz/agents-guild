import { realpathSync, statSync } from "node:fs";
import { isAbsolute } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { areNested } from "../../core/ports/folders.ts";
import { isValidName, normalName } from "../../core/ports/names.ts";
import type { TeamRules } from "../../core/ports/rooms.ts";
import { type Bot, type NewBot, type NewProject, type Store } from "../../core/ports/store.ts";
import type { Deliveries } from "./deliveries.ts";
import { leaveCards } from "./board.ts";
import { createCategories } from "./categories.ts";
import { deleteImagesOf } from "./image-owners.ts";
import { createMessages } from "./messages.ts";
import { createOpenChanges } from "./open-changes.ts";
import { inTransaction } from "./rows.ts";
import { endRuns } from "./runs.ts";
import { startAndStopBots } from "./sessions.ts";
import { cancelWithoutPermission, changeModels } from "./bot-model-changes.ts";
import { recordApprovals } from "./user-approvals.ts";
import { createTeamChanges, isTooLong, organizeTheTeam } from "./team-changes.ts";

function realFolder(folder: string): string | null {
  const isFolder = isAbsolute(folder) && statSync(folder, { throwIfNoEntry: false })?.isDirectory();
  return isFolder ? realpathSync.native(folder) : null;
}

const nameIn = (value: unknown): string | null => (value === null ? null : String(value));

const botOf = (row: Readonly<Record<string, unknown>>): Bot => ({
  id: Number(row["id"]),
  project: Number(row["project"]),
  name: String(row["name"]),
  agent: String(row["agent"]),
  folder: String(row["folder"]),
  description: String(row["description"]),
  descriptionVersion: Number(row["description_version"]),
  look: { version: Number(row["look_version"]), class: nameIn(row["class"]), color: nameIn(row["color"]) },
  isOn: row["is_on"] === 1,
  createdAtMilliseconds: Number(row["created_ms"]),
});

export function createStore(database: DatabaseSync, teamFolder: string, copies: Pick<Store, "copyDaily" | "lastGoodCopy">, deliveries: Deliveries, rules: TeamRules, takeStartsBack: (bot: number, nowMilliseconds: number) => void, now: () => number): Store {
  const exists = (sql: string, ...values: readonly (string | number)[]) => database.prepare(sql).get(...values) !== undefined;
  const insert = (sql: string, ...values: readonly (string | number | null)[]) => Number(database.prepare(sql).run(...values).lastInsertRowid);
  const isNameTaken = (project: number, name: string, except: number) => exists("select 1 from bot where project = ? and name = ? and id <> ? and removed_ms is null", project, name, except);

  return {
    projects: () => database.prepare("select id, name, card_prefix from project order by id").all().map((row) => ({ id: Number(row["id"]), name: String(row["name"]), cardPrefix: String(row["card_prefix"]) })),

    createProject: ({ name, cardPrefix }: NewProject) =>
      inTransaction(database, () => {
        if (exists("select 1 from project where name = ?", name)) return { kind: "nameTaken" };
        if (exists("select 1 from project where card_prefix = ?", cardPrefix)) return { kind: "cardPrefixTaken" };
        return { kind: "created", id: insert("insert into project (name, card_prefix) values (?, ?)", name, cardPrefix) };
      }),

    bots: (project) => database.prepare("select * from bot where project = ? and removed_ms is null order by id").all(project).map(botOf),

    removedBots: (project) => database.prepare("select name, folder from bot where project = ? and removed_ms is not null order by id").all(project).map((row) => ({ name: String(row["name"]), folder: String(row["folder"]) })),

    botsBeside: (session) =>
      database
        .prepare("select other.* from session join bot on bot.id = session.bot join bot as other on other.project = bot.project where session.id = ? and session.ended_ms is null and other.id <> bot.id and other.removed_ms is null order by other.id")
        .all(session)
        .map(botOf),

    createBot: ({ project, name: givenName, agent, folder, description, reusesFolder, class: chosenClass, color }: NewBot, nowMilliseconds) =>
      inTransaction(database, () => {
        const name = normalName(givenName);
        if (!exists("select 1 from project where id = ?", project)) return { kind: "projectNotFound" };
        if (!isValidName(name)) return { kind: "invalidName" };
        if (deliveries.userCalls.isUserName(name)) return { kind: "nameOfUser" };
        if (isNameTaken(project, name, 0)) return { kind: "nameTaken" };
        if (isTooLong(description)) return { kind: "descriptionTooLong" };
        const place = realFolder(folder);
        if (place === null) return { kind: "folderNotFound" };
        if (areNested(place, teamFolder)) return { kind: "folderOfTeam" };
        if (exists("select 1 from bot where folder = ? and removed_ms is null", place)) return { kind: "folderTaken" };
        if (database.prepare("select folder from bot where removed_ms is null").all().some((row) => areNested(place, String(row["folder"])))) return { kind: "folderOverlapsBot" };
        if (!reusesFolder && exists("select 1 from bot where folder = ?", place)) return { kind: "folderOfRemovedBot" };
        return { kind: "created", id: insert("insert into bot (project, name, agent, folder, description, created_ms, class, color) values (?, ?, ?, ?, ?, ?, ?, ?)", project, name, agent, place, description, nowMilliseconds, chosenClass ?? null, color ?? null) };
      }),

    renameBot: (id, givenName) =>
      inTransaction(database, () => {
        const name = normalName(givenName);
        const bot = database.prepare("select project from bot where id = ? and removed_ms is null").get(id);
        if (!bot) return "notFound";
        if (!isValidName(name)) return "invalidName";
        if (deliveries.userCalls.isUserName(name)) return "nameOfUser";
        if (isNameTaken(Number(bot["project"]), name, id)) return "nameTaken";
        database.prepare("update bot set name = ? where id = ?").run(name, id);
        return "renamed";
      }),

    chooseLook: (id, version, { class: chosenClass, color }) =>
      inTransaction(database, () => {
        if (!exists("select 1 from bot where id = ? and removed_ms is null", id)) return { kind: "notFound" };
        const { changes } = database.prepare("update bot set class = coalesce(?, class), color = coalesce(?, color), look_version = look_version + 1 where id = ? and look_version = ?").run(chosenClass ?? null, color ?? null, id, version);
        if (!changes) return { kind: "lookChanged" };
        createOpenChanges(database, now).closeLooksOf(id);
        return { kind: "chosen", version: version + 1 };
      }),

    folderOf: (bot) => {
      const row = database.prepare("select folder from bot where id = ?").get(bot);
      return row ? String(row["folder"]) : null;
    },

    foldersBeside: (bot) =>
      database
        .prepare("select other.id, other.folder, other.removed_ms is not null as is_removed from bot join bot as other on other.project = bot.project and other.id <> bot.id where bot.id = ? order by is_removed, other.id")
        .all(bot)
        .map((row) => ({ bot: Number(row["id"]), folder: String(row["folder"]), isRemoved: row["is_removed"] === 1 })),

    removeBot: (id, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!exists("select 1 from bot where id = ? and removed_ms is null", id)) return "notFound";
        if (exists("select 1 from delivery where bot = ? and state = 'sending'", id)) return "sending";
        takeStartsBack(id, nowMilliseconds);
        database.prepare("delete from permission where bot = ? and name in (?, ?, ?, ?)").run(id, startAndStopBots, organizeTheTeam, changeModels, recordApprovals);
        cancelWithoutPermission(database, nowMilliseconds);
        deliveries.changeAll("delivery.bot = ? and delivery.ended_ms is null", id, rules.botRemoved, nowMilliseconds);
        database.prepare("update session set ended_ms = ? where bot = ? and ended_ms is null").run(nowMilliseconds, id);
        deleteImagesOf(database, { bot: id }, nowMilliseconds);
        endRuns(database, "bot", id, rules.runs.endWithBot, nowMilliseconds);
        deliveries.tellStarters(nowMilliseconds);
        leaveCards(database, id, nowMilliseconds);
        deliveries.userCalls.close("bot", id, nowMilliseconds);
        database.prepare("delete from member where bot = ?").run(id);
        database.prepare("update bot set removed_ms = ?, is_on = 0 where id = ?").run(nowMilliseconds, id);
        return "removed";
      }),

    ...createCategories(database, now),
    ...createTeamChanges(database, now),
    ...createMessages(database, deliveries, rules),
    ...copies,
  };
}
