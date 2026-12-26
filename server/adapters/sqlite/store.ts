import type { DatabaseSync } from "node:sqlite";
import { isValidName, normalName } from "../../core/ports/names.ts";
import type { TeamRules } from "../../core/ports/rooms.ts";
import { type Bot, mostPinned, type NewBot, type NewProject, type Store } from "../../core/ports/store.ts";
import type { Deliveries } from "./deliveries.ts";
import { createArchives } from "./archives.ts";
import { leaveCards } from "./board.ts";
import { createCategories } from "./categories.ts";
import type { Creations } from "./creations.ts";
import { deleteImagesOf } from "./image-owners.ts";
import { createLeads, leaveBotsWithoutLead } from "./leads.ts";
import { createMessages } from "./messages.ts";
import { createOpenChanges } from "./open-changes.ts";
import { cancelRemindersOf } from "./own-reminders.ts";
import { inTransaction } from "./rows.ts";
import { endRuns } from "./runs.ts";
import { startAndStopBots } from "./sessions.ts";
import { cancelWithoutPermission, changeModels } from "./bot-model-changes.ts";
import { recordApprovals } from "./user-approvals.ts";
import { createTeamChanges, organizeTheTeam } from "./team-changes.ts";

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
  lead: { version: Number(row["lead_version"]), bot: row["lead"] === null || row["is_lead_archived"] === 1 ? null : Number(row["lead"]), removed: nameIn(row["removed_lead"]) },
  pinnedAtMilliseconds: typeof row["pinned_ms"] === "number" ? row["pinned_ms"] : null,
  isOn: row["is_on"] === 1,
  archivedAtMilliseconds: typeof row["archived_ms"] === "number" ? row["archived_ms"] : null,
  createdAtMilliseconds: Number(row["created_ms"]),
});

const removedLeadOf = (bot: "bot" | "other") => `(select name from bot as gone where gone.id = ${bot}.lead_removed) as removed_lead, exists (select 1 from bot as leading where leading.id = ${bot}.lead and leading.archived_ms is not null) as is_lead_archived`;

export function createStore(database: DatabaseSync, creations: Creations, copies: Pick<Store, "copyDaily" | "lastGoodCopy">, deliveries: Deliveries, rules: TeamRules, takeStartsBack: (bot: number, nowMilliseconds: number) => void, now: () => number): Store {
  const exists = (sql: string, ...values: readonly (string | number)[]) => database.prepare(sql).get(...values) !== undefined;
  const isNameTaken = (project: number, name: string, except: number) => exists("select 1 from bot where project = ? and name = ? and id <> ? and removed_ms is null", project, name, except);

  return {
    projects: () => database.prepare("select id, name, card_prefix, sends_during_work from project order by id").all().map((row) => ({ id: Number(row["id"]), name: String(row["name"]), cardPrefix: String(row["card_prefix"]), sendsDuringWork: row["sends_during_work"] === 1 })),

    setSendsDuringWork: (project, isOn) => (database.prepare("update project set sends_during_work = ? where id = ?").run(isOn ? 1 : 0, project).changes ? "changed" : "notFound"),

    createProject: (project: NewProject) => inTransaction(database, () => creations.createProject(project)),

    bots: (project) => database.prepare(`select *, ${removedLeadOf("bot")} from bot where project = ? and removed_ms is null order by id`).all(project).map(botOf),

    removedBots: (project) => database.prepare("select name, folder from bot where project = ? and removed_ms is not null order by id").all(project).map((row) => ({ name: String(row["name"]), folder: String(row["folder"]) })),

    botsBeside: (session) =>
      database
        .prepare(`select other.*, ${removedLeadOf("other")} from session join bot on bot.id = session.bot join bot as other on other.project = bot.project where session.id = ? and session.ended_ms is null and other.id <> bot.id and other.removed_ms is null order by other.id`)
        .all(session)
        .map(botOf),

    createBot: (bot: NewBot, nowMilliseconds) => inTransaction(database, () => creations.createBot(bot, nowMilliseconds)),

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

    pinBot: (id, nowMilliseconds) =>
      inTransaction(database, () => {
        const bot = database.prepare("select project, pinned_ms, removing_ms, archived_ms from bot where id = ? and removed_ms is null").get(id);
        if (!bot) return "notFound";
        if (bot["removing_ms"] !== null) return "beingRemoved";
        if (bot["archived_ms"] !== null) return "botArchived";
        if (bot["pinned_ms"] !== null) return "pinned";
        const others = database.prepare("select count(*) as count, max(pinned_ms) as last from bot where project = ? and pinned_ms is not null and removed_ms is null").get(Number(bot["project"]));
        if (Number(others?.["count"]) >= mostPinned) return "tooManyPinned";
        // After the last one, also when the clock went back.
        database.prepare("update bot set pinned_ms = ? where id = ?").run(Math.max(nowMilliseconds, Number(others?.["last"] ?? 0) + 1), id);
        return "pinned";
      }),

    unpinBot: (id) => (database.prepare("update bot set pinned_ms = null where id = ? and removed_ms is null").run(id).changes ? "unpinned" : "notFound"),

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
        cancelRemindersOf(database, id, nowMilliseconds);
        leaveBotsWithoutLead(database, id, now);
        deliveries.userCalls.close("bot", id, nowMilliseconds);
        database.prepare("delete from member where bot = ?").run(id);
        database.prepare("update bot set removed_ms = ?, is_on = 0, pinned_ms = null where id = ?").run(nowMilliseconds, id);
        return "removed";
      }),

    ...createArchives(database, deliveries, rules),
    ...createCategories(database, now),
    ...createTeamChanges(database, now),
    ...createLeads(database, now),
    ...createMessages(database, deliveries, rules),
    ...copies,
  };
}
