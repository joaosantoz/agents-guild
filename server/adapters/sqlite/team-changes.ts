import type { DatabaseSync } from "node:sqlite";
import { normalName } from "../../core/ports/names.ts";
import { longestDescription } from "../../core/ports/store.ts";
import type { DescribeAsBot, DescribedAsBot, TeamChangeStore } from "../../core/ports/team-changes.ts";
import { inTransaction } from "./rows.ts";

type Value = string | number;

export const organizeTheTeam = "organize the team";

export const isTooLong = (description: string): boolean => [...description].length > longestDescription;

export function createTeamChanges(database: DatabaseSync): TeamChangeStore {
  const one = (sql: string, ...values: readonly Value[]) => database.prepare(sql).get(...values);
  const run = (sql: string, ...values: readonly Value[]) => database.prepare(sql).run(...values);

  const write = (bot: number, description: string) => run("update bot set description = ?, description_version = description_version + 1 where id = ?", description, bot);

  function describedAsBot({ session, name, version, description }: DescribeAsBot, nowMilliseconds: number): DescribedAsBot {
    const caller = one("select bot.id, bot.project from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null and bot.is_on = 1 and bot.removing_ms is null and bot.removed_ms is null", session);
    if (!caller) return { kind: "callerNotFound" };
    if (!one("select 1 from permission where bot = ? and name = ?", Number(caller["id"]), organizeTheTeam)) return { kind: "mayNotOrganize" };
    const bot = one("select id, description, description_version, removing_ms from bot where project = ? and name = ? and removed_ms is null", Number(caller["project"]), normalName(name));
    if (!bot) return { kind: "notFound" };
    if (bot["removing_ms"] !== null) return { kind: "beingRemoved" };
    if (bot["description_version"] !== version) return { kind: "changed" };
    if (bot["description"] === description) return { kind: "sameDescription" };
    if (isTooLong(description)) return { kind: "descriptionTooLong" };
    run("insert into team_change (project, author, kind, bot, before, after, created_ms) values (?, ?, 'description', ?, ?, ?, ?)", Number(caller["project"]), Number(caller["id"]), Number(bot["id"]), String(bot["description"]), description, nowMilliseconds);
    write(Number(bot["id"]), description);
    return { kind: "described", version: version + 1 };
  }

  return {
    rolesFor: (session) => {
      const caller = one("select bot, project from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null", session);
      if (!caller) return null;
      return database
        .prepare("select id, name, description, description_version from bot where project = ? and removed_ms is null order by id")
        .all(Number(caller["project"]))
        .map((row) => ({ name: String(row["name"]), description: String(row["description"]), version: Number(row["description_version"]), isCaller: row["id"] === caller["bot"] }));
    },

    describeBot: (id, description, version, nowMilliseconds) =>
      inTransaction(database, () => {
        if (isTooLong(description)) return "descriptionTooLong";
        const bot = one("select description, description_version from bot where id = ? and removed_ms is null", id);
        if (!bot) return "notFound";
        if (version !== null && bot["description_version"] !== version) return "changed";
        if (bot["description"] === description) return "described";
        run("update team_change set closed_ms = ?, closed_by = 'user' where kind = 'description' and bot = ? and closed_ms is null", nowMilliseconds, id);
        write(id, description);
        return "described";
      }),

    describeAsBot: (request, nowMilliseconds) => inTransaction(database, () => describedAsBot(request, nowMilliseconds)),

    descriptionChanges: () =>
      database
        .prepare(
          `select team_change.id, team_change.bot, team_change.author, author.name, team_change.before, team_change.created_ms from team_change join bot as author on author.id = team_change.author
          where team_change.id in (select max(id) from team_change where kind = 'description' and closed_ms is null group by bot)`,
        )
        .all()
        .map((row) => ({ id: Number(row["id"]), bot: Number(row["bot"]), author: { bot: Number(row["author"]), name: String(row["name"]) }, before: String(row["before"]), atMilliseconds: Number(row["created_ms"]) })),

    undoChange: (change, version, nowMilliseconds) =>
      inTransaction(database, () => {
        const saved = one("select team_change.bot, before, closed_ms, description_version from team_change join bot on bot.id = team_change.bot where team_change.id = ? and kind = 'description' and bot.removed_ms is null", change);
        if (!saved) return "notFound";
        const bot = Number(saved["bot"]);
        const isNewest = !one("select 1 from team_change where kind = 'description' and bot = ? and closed_ms is null and id > ?", bot, change);
        if (saved["closed_ms"] !== null || saved["description_version"] !== version || !isNewest) return "changed";
        run("update team_change set closed_ms = ?, closed_by = 'undo' where id = ?", nowMilliseconds, change);
        write(bot, String(saved["before"]));
        return "undone";
      }),
  };
}
