import type { DatabaseSync } from "node:sqlite";

// Closes the changes of bots that nobody can undo anymore.
export function createOpenChanges(database: DatabaseSync, now: () => number) {
  const close = (where: string, ...values: readonly (string | number)[]) => void database.prepare(`update team_change set closed_ms = ?, closed_by = 'user' where closed_ms is null and ${where}`).run(now(), ...values);

  // The older ones too: they go back from a category that the bot doesn't have anymore.
  function closeWithCategory(category: number): void {
    const newest = database.prepare("select bot, max(id) as id from team_change where kind = 'category' and closed_ms is null and ? in (before, after) group by bot").all(String(category));
    newest.forEach(({ bot, id }) => close("kind = 'category' and bot = ? and id <= ?", Number(bot), Number(id)));
  }

  return {
    closeOfProject: (project: number) => close("project = ? and bot is null", project),
    closeOfBot: (bot: number) => close("kind = 'category' and bot = ?", bot),
    closeLooksOf: (bot: number) => close("kind = 'look' and bot = ?", bot),
    // Its bots lost it, and no bot can go back to it.
    closeWithCategory,
  };
}
