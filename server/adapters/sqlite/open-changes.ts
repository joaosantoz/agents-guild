import type { DatabaseSync } from "node:sqlite";

// Closes the changes of bots about categories that nobody can undo anymore.
export function createOpenChanges(database: DatabaseSync, now: () => number) {
  const close = (where: string, ...values: readonly (string | number)[]) => void database.prepare(`update team_change set closed_ms = ?, closed_by = 'user' where closed_ms is null and ${where}`).run(now(), ...values);

  return {
    closeOfProject: (project: number) => close("project = ? and bot is null", project),
    closeOfBot: (bot: number) => close("kind = 'category' and bot = ?", bot),
    // Its bots lost it, and no bot can go back to it.
    closeWithCategory: (category: number) => close("kind = 'category' and ? in (before, after)", String(category)),
  };
}
