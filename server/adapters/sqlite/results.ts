import type { DatabaseSync } from "node:sqlite";
import { type DeliveryState, deliveryStates } from "../../core/ports/deliveries.ts";
import { type AskedRun, type Ending, type NewResult, resultKinds, type ResultView, type ResultWait, type RunResult } from "../../core/ports/results.ts";

const wasSent = "exists (select 1 from mark join delivery on delivery.id = mark.delivery join message on message.id = delivery.message where message.run = card_run.id and mark.refused_ms is null)";

function stateOf(value: unknown): DeliveryState {
  const known = deliveryStates.find((state) => state === value);
  if (!known) throw new Error("A result has a delivery whose state isn't known");
  return known;
}

export function resultViewOf(database: DatabaseSync, session: number, run: number): ResultView | null {
  const row = database
    .prepare(
      `select bot.id, bot.agent, bot.project, (select id from delivery where delivery.session = session.id and state in ('sending', 'arrived') order by id desc limit 1) as delivery
      from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null and bot.removed_ms is null`,
    )
    .get(session);
  if (!row) return null;
  const asked = database.prepare(`select card.number, card_run.bot, card_run.ended_ms, ${wasSent} as was_sent from card_run join card on card.id = card_run.card where card_run.id = ? and card.project = ?`).get(run, Number(row["project"]));
  const found: AskedRun | null = asked ? { card: Number(asked["number"]), bot: Number(asked["bot"]), hasEnded: asked["ended_ms"] !== null, wasSent: asked["was_sent"] === 1 } : null;
  return { bot: Number(row["id"]), agent: String(row["agent"]), openDelivery: typeof row["delivery"] === "number" ? row["delivery"] : null, run: found };
}

export function saveResult(database: DatabaseSync, { run, session, kind, text, receipt }: NewResult, delivery: number | null, nowMilliseconds: number): void {
  database.prepare("insert into card_result (run, session, delivery, kind, text, receipt, given_ms) values (?, ?, ?, ?, ?, ?, ?)").run(run, session, delivery, kind, text, receipt, nowMilliseconds);
}

export function waitingResults(database: DatabaseSync): readonly ResultWait[] {
  return database
    .prepare(
      `select card_result.*, card_run.bot, bot.agent, bot.folder, session.ended_ms, delivery.state
      from card_result join card_run on card_run.id = card_result.run join bot on bot.id = card_run.bot join session on session.id = card_result.session left join delivery on delivery.id = card_result.delivery
      where card_result.settled_ms is null and card_run.ended_ms is null order by card_result.id`,
    )
    .all()
    .map((row) => ({
      id: Number(row["id"]),
      run: Number(row["run"]),
      bot: Number(row["bot"]),
      agent: String(row["agent"]),
      folder: String(row["folder"]),
      session: Number(row["session"]),
      isSessionOpen: row["ended_ms"] === null,
      receipt: String(row["receipt"]),
      givenAtMilliseconds: Number(row["given_ms"]),
      delivery: row["delivery"] === null ? null : { id: Number(row["delivery"]), state: stateOf(row["state"]) },
    }));
}

type SavedResult = RunResult & { readonly run: number; readonly bot: number; readonly givenAtMilliseconds: number; readonly isLate: boolean };

export function openResult(database: DatabaseSync, id: number): SavedResult | null {
  const row = database
    .prepare(
      `select card_result.*, card_run.bot, exists (select 1 from card_result as later where later.run = card_result.run and later.id > card_result.id and later.outcome = 'counted') as is_late
      from card_result join card_run on card_run.id = card_result.run where card_result.id = ? and card_result.settled_ms is null and card_run.ended_ms is null`,
    )
    .get(id);
  const kind = resultKinds.find((one) => one === row?.["kind"]);
  return row && kind ? { kind, text: String(row["text"]), run: Number(row["run"]), bot: Number(row["bot"]), givenAtMilliseconds: Number(row["given_ms"]), isLate: row["is_late"] === 1 } : null;
}

export function saveEnding(database: DatabaseSync, id: number, ending: Ending, nowMilliseconds: number): void {
  database.prepare("update card_result set settled_ms = ?, outcome = ?, reason = ? where id = ?").run(nowMilliseconds, ending.kind, ending.kind === "dropped" ? ending.reason : null, id);
}

export function questionOf(database: DatabaseSync, run: number): { readonly id: number; readonly text: string } | null {
  const row = database.prepare("select card_result.id, card_result.text from card_run join card_result on card_result.id = card_run.question where card_run.id = ?").get(run);
  return row ? { id: Number(row["id"]), text: String(row["text"]) } : null;
}

export function askUser(database: DatabaseSync, run: number, question: number | null): void {
  database.prepare("update card_run set state = case when ?1 is null then 'open' else 'needs user' end, question = ?1, version = version + 1 where id = ?2").run(question, run);
}
