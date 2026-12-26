import type { DatabaseSync } from "node:sqlite";
import type { LeadChosen, LeadStore } from "../../core/ports/leads.ts";
import { createOpenChanges } from "./open-changes.ts";
import { inTransaction } from "./rows.ts";

// Without a transaction of its own, so that a change of a bot saves its record in the same one.
export function createLeadWrites(database: DatabaseSync) {
  const one = (sql: string, ...values: readonly number[]) => database.prepare(sql).get(...values);

  const closesCircle = (bot: number, lead: number): boolean =>
    one("with recursive above (id) as (select ?1 union select bot.lead from bot join above on bot.id = above.id where bot.lead is not null) select 1 from above where id = ?2", lead, bot) !== undefined;

  function problemWithLead(bot: number, project: number, lead: number): "leadNotFound" | "itself" | "circle" | null {
    if (bot === lead) return "itself";
    if (!one("select 1 from bot where id = ? and project = ? and removing_ms is null and archived_ms is null and removed_ms is null", lead, project)) return "leadNotFound";
    return closesCircle(bot, lead) ? "circle" : null;
  }

  return {
    chooseLead(bot: number, version: number, lead: number | null): LeadChosen {
      const row = one("select project, lead_version, removing_ms from bot where id = ? and removed_ms is null", bot);
      if (!row) return { kind: "notFound" };
      if (row["removing_ms"] !== null) return { kind: "beingRemoved" };
      if (row["lead_version"] !== version) return { kind: "changed" };
      const problem = lead === null ? null : problemWithLead(bot, Number(row["project"]), lead);
      if (problem) return { kind: problem };
      database.prepare("update bot set lead = ?, lead_removed = null, lead_version = lead_version + 1 where id = ?").run(lead, bot);
      return { kind: "chosen", version: version + 1 };
    },
  };
}

export function createLeads(database: DatabaseSync, now: () => number): Pick<LeadStore, "chooseLead"> {
  const writes = createLeadWrites(database);
  const open = createOpenChanges(database, now);
  return {
    // A choice of the user closes the ones of bots that it replaces, so an undo never takes it back.
    chooseLead: (bot, version, lead) =>
      inTransaction(database, () => {
        const result = writes.chooseLead(bot, version, lead);
        if (result.kind === "chosen") open.closeLeadsOf(bot);
        return result;
      }),
  };
}

// Inside the transaction that removes the lead.
export function leaveBotsWithoutLead(database: DatabaseSync, lead: number, now: () => number): void {
  createOpenChanges(database, now).closeWithLead(lead);
  database.prepare("update bot set lead = null, lead_removed = ?1, lead_version = lead_version + 1 where lead = ?1").run(lead);
}
