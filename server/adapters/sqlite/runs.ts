import type { DatabaseSync } from "node:sqlite";
import type { EndedRun } from "../../core/ports/bot-starts.ts";
import { reasonTexts } from "../../core/ports/deliveries.ts";
import { type OpenRun, type RunEnd, runReasons } from "../../core/ports/runs.ts";
import { checkOfRun, checkStateOf, endChecksOf } from "./check-runs.ts";
import { endedState, placeInHistory } from "./history.ts";

const { afterChange, step } = placeInHistory("card_run.card");
const deliveriesOfRun = "from delivery join message on message.id = delivery.message where message.run = card_run.id and delivery";
const owners = { run: "card_run.id = ?1", bot: "card_run.bot = ?1", team: "?1 is null" } as const;

const waitsForCards = "exists (select 1 from run_wait where run = card_run.id and let_go_ms is null)";

export function openRunOf(database: DatabaseSync, card: number): OpenRun | null {
  const row = database
    .prepare(
      `select id, state, check_at_start, ${checkOfRun} as check_state, exists (select 1 ${deliveriesOfRun}.state = 'waiting') and not exists (select 1 ${deliveriesOfRun}.state in ('sending', 'arrived', 'unconfirmed'))
          and not exists (select 1 ${deliveriesOfRun}.state = 'waiting' and exists (select 1 from delivery as earlier where earlier.message = delivery.message and earlier.id < delivery.id)) as is_waiting,
        not exists (select 1 ${deliveriesOfRun}.state <> 'waiting') as can_cancel, ${waitsForCards} as waits_for_cards
      from card_run where card = ? and ended_ms is null`,
    )
    .get(card);
  if (!row) return null;
  const waits = row["waits_for_cards"] === 1;
  return { id: Number(row["id"]), needsUser: row["state"] === "needs user", isWaiting: waits || row["is_waiting"] === 1, canCancel: waits || (row["is_waiting"] === 1 && row["can_cancel"] === 1), waitsForCards: waits, checkAtStart: row["check_at_start"] === null ? null : Number(row["check_at_start"]), check: checkStateOf(row["check_state"]) };
}

export function endRuns(database: DatabaseSync, of: keyof typeof owners, id: number | null, end: RunEnd, nowMilliseconds: number): number {
  endChecksOf(database, owners[of], id, end.by, nowMilliseconds);
  const [reason, text] = "text" in end ? [null, end.text] : [end.reason, null];
  const { changes } = database
    .prepare(`update card_run set state = ?2, reason = ?3, ended_by = ?4, ended_ms = ?5, result_text = ?6, is_wait = ?7, version = version + 1, after_change = ${afterChange}, step = ${step} where ended_ms is null and ${owners[of]}`)
    .run(id, end.state === "waiting" ? "not finished" : end.state, reason, end.by, nowMilliseconds, text, Number(end.state === "waiting"));
  return Number(changes);
}

export type SavedRun = { readonly id: number; readonly card: number; readonly bot: number; readonly isCancelledByUser: boolean; readonly leftPlace: string | null; readonly leftPosition: number; readonly wasFixed: boolean };

export function savedRun(database: DatabaseSync, by: "id" | "request", value: number | string): SavedRun | null {
  const row = database.prepare(`select * from card_run where ${by} = ?`).get(value);
  if (!row) return null;
  const leftPlace = typeof row["left_place"] === "string" ? row["left_place"] : null;
  return { id: Number(row["id"]), card: Number(row["card"]), bot: Number(row["bot"]), isCancelledByUser: row["reason"] === runReasons.cancelledByUser, leftPlace, leftPosition: Number(row["left_position"]), wasFixed: row["was_fixed"] === 1 };
}

export const nextRun = (database: DatabaseSync): number => 1 + Number(database.prepare("select seq from sqlite_sequence where name = 'card_run'").get()?.["seq"] ?? 0);

export function saveRunMessage(database: DatabaseSync, { run, part, text, request }: { readonly run: number; readonly part: "card" | "answer" | "reminder" | "check"; readonly text: string; readonly request?: string }, nowMilliseconds: number): void {
  const { lastInsertRowid } = database.prepare("insert into message (project, author, text, created_ms, run, request, run_part) select project, 'app', ?, ?, id, ?, ? from card_run where id = ?").run(text, nowMilliseconds, request ?? null, part, run);
  database.prepare("insert into delivery (message, project, bot) select message.id, message.project, card_run.bot from message join card_run on card_run.id = message.run where message.id = ?").run(lastInsertRowid);
}

export type NewRun = { readonly request: string; readonly startedBy: number | null; readonly bot: number; readonly check: number | null; readonly text: string; readonly waits: boolean; readonly continues?: number; readonly left: { readonly place: string; readonly position: number; readonly isFixed: boolean } };

export function saveRun(database: DatabaseSync, card: number, { request, startedBy, bot, check, text, waits, continues, left }: NewRun, nowMilliseconds: number): number {
  const insert = (sql: string, ...values: readonly (string | number | null)[]) => Number(database.prepare(sql).run(...values).lastInsertRowid);
  const run = insert(
    "insert into card_run (card, project, bot, card_version, request, left_place, left_position, was_fixed, started_ms, check_at_start, started_by, continues, start_change) select id, project, ?, version, ?, ?, ?, ?, ?, ?, ?, ?, (select max(id) from card_change where card = card.id) from card where id = ?",
    bot, request, left.place, left.position, Number(left.isFixed && !waits), nowMilliseconds, check, startedBy, continues ?? null, card,
  );
  if (waits) insert("insert into run_wait (run, text, last_change, started_ms) values (?, ?, (select max(id) from card_change where card = ?), ?)", run, text, card, nowMilliseconds);
  if (!waits) saveRunMessage(database, { run, part: "card", text }, nowMilliseconds);
  database
    .prepare("update delivery set inbox_done_ms = ended_ms where state in ('failed', 'interrupted') and inbox_done_ms is null and (message in (select message.id from message join card_run on card_run.id = message.run where card_run.card = ?1) or id in (select answered_in from card_run where card = ?1))")
    .run(card);
  return run;
}

const textOrNull = (value: unknown) => (typeof value === "string" ? value : null);
const numberOrNull = (value: unknown) => (typeof value === "number" ? value : null);

export const endedRunsOf = (database: DatabaseSync, card: number): readonly EndedRun[] =>
  database
    .prepare(`select ${endedState} as state, ended_by, reason, started_by, continues, start_change, exists (select 1 from run_wait where run_wait.run = card_run.id and let_go_ms is null) as is_waiting,
      ended_by = 'app' and exists (select 1 from delivery join message on message.id = delivery.message join session on session.id = delivery.session where (message.run = card_run.id or delivery.id = card_run.answered_in) and session.crash is not null and delivery.state = 'interrupted' and delivery.reason = ?) as was_cut from card_run where card = ? and ended_ms is not null order by id desc`)
    .all(reasonTexts.terminalEnded, card)
    .map((row) => ({
      state: String(row["state"]),
      endedBy: String(row["ended_by"]),
      reason: textOrNull(row["reason"]),
      isStartedByUser: row["started_by"] === null && row["continues"] === null,
      hasBegun: row["is_waiting"] === 0,
      ...(row["was_cut"] === 1 && { wasCut: true }),
      startChange: numberOrNull(row["start_change"]),
    }));
