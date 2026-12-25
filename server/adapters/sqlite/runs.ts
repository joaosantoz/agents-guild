import type { DatabaseSync } from "node:sqlite";
import { type OpenRun, type RunEnd, runReasons } from "../../core/ports/runs.ts";
import { placeInHistory } from "./history.ts";

const { afterChange, step } = placeInHistory("card_run.card");
const deliveriesOfRun = "from delivery join message on message.id = delivery.message where message.run = card_run.id and delivery";
const owners = { run: "id = ?1", bot: "bot = ?1", team: "?1 is null" } as const;

export function openRunOf(database: DatabaseSync, card: number): OpenRun | null {
  const row = database
    .prepare(
      `select id, state, exists (select 1 ${deliveriesOfRun}.state = 'waiting') and not exists (select 1 ${deliveriesOfRun}.state in ('sending', 'arrived', 'unconfirmed')) as is_waiting
      from card_run where card = ? and ended_ms is null`,
    )
    .get(card);
  return row ? { id: Number(row["id"]), needsUser: row["state"] === "needs user", isWaiting: row["is_waiting"] === 1 } : null;
}

export function endRuns(database: DatabaseSync, of: keyof typeof owners, id: number | null, { state, reason, by }: RunEnd, nowMilliseconds: number): number {
  const { changes } = database
    .prepare(`update card_run set state = ?2, reason = ?3, ended_by = ?4, ended_ms = ?5, version = version + 1, after_change = ${afterChange}, step = ${step} where ended_ms is null and ${owners[of]}`)
    .run(id, state, runReasons[reason], by, nowMilliseconds);
  return Number(changes);
}
