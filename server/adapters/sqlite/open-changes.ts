import type { DatabaseSync } from "node:sqlite";

// Closes the changes of bots that nobody can undo anymore.
export function createOpenChanges(database: DatabaseSync, now: () => number) {
  const closeBy = (by: "user" | "removal", where: string, ...values: readonly (string | number)[]) => void database.prepare(`update team_change set closed_ms = ?, closed_by = ? where closed_ms is null and ${where}`).run(now(), by, ...values);
  const close = (where: string, ...values: readonly (string | number)[]) => closeBy("user", where, ...values);

  // The older ones too: they go back from a category or a lead that the bot doesn't have anymore.
  function closeWith(kind: "category" | "lead", value: number, by: "user" | "removal"): void {
    const newest = database.prepare("select bot, max(id) as id from team_change where kind = ? and closed_ms is null and ? in (before, after) group by bot").all(kind, String(value));
    newest.forEach(({ bot, id }) => closeBy(by, "kind = ? and bot = ? and id <= ?", kind, Number(bot), Number(id)));
  }

  return {
    closeOfProject: (project: number) => close("project = ? and bot is null", project),
    closeOfBot: (bot: number) => close("kind = 'category' and bot = ?", bot),
    closeLooksOf: (bot: number) => close("kind = 'look' and bot = ?", bot),
    // Its bots lost it, and no bot can go back to it.
    closeWithCategory: (category: number) => closeWith("category", category, "user"),
    closeLeadsOf: (bot: number) => close("kind = 'lead' and bot = ?", bot),
    closeWithLead: (lead: number) => closeWith("lead", lead, "removal"),
  };
}
