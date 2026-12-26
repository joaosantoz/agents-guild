import type { DatabaseSync } from "node:sqlite";
import { checkOfRun, isInCheck, worktreeBase } from "./check-runs.ts";
import { messagesOfReminders, waitsForReminder } from "./own-reminders.ts";
import { columnsOf } from "./last-words.ts";
import { reachedAfter } from "./written-after.ts";
import { type DeliveryState, deliveryStates } from "../../core/ports/deliveries.ts";
import { type AskedRun, type Ending, type NewResult, type QuestionView, resultKinds, type ResultView, type ResultWait, type RunResult, type SilentQuestion, type SilentRun } from "../../core/ports/results.ts";
import type { LastWords } from "../../core/ports/works.ts";

const wasSent = "exists (select 1 from mark join delivery on delivery.id = mark.delivery join message on message.id = delivery.message where message.run = card_run.id and mark.refused_ms is null)";

function stateOf(value: unknown): DeliveryState {
  const known = deliveryStates.find((state) => state === value);
  if (!known) throw new Error("A result has a delivery whose state isn't known");
  return known;
}

export function resultViewOf(database: DatabaseSync, session: number, run: number): Omit<ResultView, "wait"> | null {
  const row = database
    .prepare(
      `select bot.id, bot.agent, bot.project, (select id from delivery where delivery.session = session.id and state in ('sending', 'arrived') order by id desc limit 1) as delivery
      from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null and bot.removed_ms is null`,
    )
    .get(session);
  if (!row) return null;
  const asked = database.prepare(`select card.number, card_run.bot, card_run.ended_ms, ${wasSent} as was_sent, ${isInCheck} as is_in_check, ${worktreeBase} as worktree_base from card_run join card on card.id = card_run.card where card_run.id = ? and card.project = ?`).get(run, Number(row["project"]));
  const open = asked && asked["ended_ms"] !== null ? database.prepare(`select id, ${wasSent} as was_sent, ${isInCheck} as is_in_check from card_run where card = (select card from card_run where id = ?) and bot = ? and ended_ms is null`).get(run, Number(row["id"])) : undefined;
  const openRun = open ? { id: Number(open["id"]), wasSent: open["was_sent"] === 1, isInCheck: open["is_in_check"] === 1 } : null;
  const found: AskedRun | null = asked ? { card: Number(asked["number"]), bot: Number(asked["bot"]), hasEnded: asked["ended_ms"] !== null, wasSent: asked["was_sent"] === 1, isInCheck: asked["is_in_check"] === 1, worktreeBase: typeof asked["worktree_base"] === "string" ? asked["worktree_base"] : null, openRun } : null;
  return { bot: Number(row["id"]), agent: String(row["agent"]), openDelivery: typeof row["delivery"] === "number" ? row["delivery"] : null, run: found };
}

export function saveResult(database: DatabaseSync, waitsFor: number | null, { run, session, kind, text, receipt, worktree }: NewResult, delivery: number | null, nowMilliseconds: number): void {
  database.prepare("insert into card_result (run, session, delivery, kind, text, receipt, given_ms, worktree, worktree_identity, is_wait, waits_for) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(run, session, delivery, kind === "waiting" ? "not finished" : kind, text, receipt, nowMilliseconds, worktree?.folder ?? null, worktree?.identity ?? null, Number(kind === "waiting"), waitsFor);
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

// A message that began to be sent before the result can still enter after it, when nobody saw it arrive. The one that was open at the result had entered.
export function marksAfterResult(database: DatabaseSync, result: number, marks: readonly string[]): readonly string[] {
  return database
    .prepare(
      `select mark.text from card_result join card_run on card_run.id = card_result.run join delivery on delivery.bot = card_run.bot join mark on mark.delivery = delivery.id
      where card_result.id = ?1 and mark.text in (select value from json_each(?2))
        and (mark.sending_ms >= card_result.given_ms or (mark.refused_ms is null and delivery.id is not card_result.delivery and coalesce(mark.arrived_ms, card_result.given_ms) >= card_result.given_ms))`,
    )
    .all(result, JSON.stringify(marks))
    .map(({ text }) => String(text));
}

export type SavedResult = RunResult & { readonly run: number; readonly bot: number; readonly givenAtMilliseconds: number; readonly isLate: boolean; readonly isInCheck: boolean; readonly waitsFor: number | null };

export function openResult(database: DatabaseSync, id: number): SavedResult | null {
  const row = database
    .prepare(
      `select card_result.*, card_run.bot, (select number from card where card.id = card_result.waits_for) as waited_number, exists (select 1 from card_result as later where later.run = card_result.run and later.id > card_result.id and later.outcome = 'counted') as is_late, ${isInCheck} as is_in_check
      from card_result join card_run on card_run.id = card_result.run where card_result.id = ? and card_result.settled_ms is null and card_run.ended_ms is null`,
    )
    .get(id);
  const kind = row?.["is_wait"] === 1 ? "waiting" : resultKinds.find((one) => one === row?.["kind"]);
  return row && kind ? { kind, text: String(row["text"]), run: Number(row["run"]), bot: Number(row["bot"]), givenAtMilliseconds: Number(row["given_ms"]), isLate: row["is_late"] === 1, isInCheck: row["is_in_check"] === 1, waitsFor: typeof row["waited_number"] === "number" ? row["waited_number"] : null } : null;
}

export function saveEnding(database: DatabaseSync, id: number, ending: Ending, nowMilliseconds: number): void {
  database.prepare("update card_result set settled_ms = ?, outcome = ?, reason = ? where id = ?").run(nowMilliseconds, ending.kind, ending.kind === "dropped" ? ending.reason : null, id);
}

export function questionOf(database: DatabaseSync, run: number): { readonly number: number; readonly text: string | null } {
  const row = database.prepare("select card_run.version, card_result.text from card_run left join card_result on card_result.id = card_run.question where card_run.id = ?").get(run);
  return { number: Number(row?.["version"]), text: typeof row?.["text"] === "string" ? row["text"] : null };
}

// A reminder that still waits would ask for a result that the user has to help with.
export const cancelReminders = (database: DatabaseSync, run: number, nowMilliseconds: number): void =>
  void database.prepare("update delivery set state = 'cancelled', ended_ms = ?, stuck_ms = null where state = 'waiting' and message in (select id from message where run = ? and run_part = 'reminder')").run(nowMilliseconds, run);

export function askUser(database: DatabaseSync, run: number, result: number | null, nowMilliseconds: number, lastWords: LastWords | null = null): void {
  cancelReminders(database, run, nowMilliseconds);
  database.prepare("update card_run set state = 'needs user', question = ?, asked_ms = ?, words = ?, words_text = ?, words_ms = ?, version = version + 1 where id = ?").run(result, nowMilliseconds, ...columnsOf(lastWords), run);
}

const newestOfRun = (which: string): string => `(select max(own_delivery.id) from delivery as own_delivery join message as own_message on own_message.id = own_delivery.message where own_message.run = card_run.id${which})`;

// The message whose turn works on the run: the last one of the run, or the turn in which the bot said that the user had answered, if that came later.
export const lastOfRun = (parts = ""): string => {
  const ofParts = parts && ` and own_message.run_part in (${parts})`;
  return `coalesce(${newestOfRun(`${ofParts} and own_message.created_ms >= card_run.answered_ms`)}, card_run.answered_in, ${newestOfRun(ofParts)})`;
};

export const endQuestion = (database: DatabaseSync, run: number): void => void database.prepare("update card_run set state = 'open', question = null, asked_ms = null, words = null, words_text = null, words_ms = null, version = version + 1 where id = ?").run(run);

// When a run began to work. A run that waited for other cards has its first message only when they are done.
export const startOfRun = "(select min(first_message.created_ms) from message as first_message where first_message.run = card_run.id)";

// When the last message of a run first went out.
export const sentOfRun = (delivery: string): string => `(select min(mark.sending_ms) from mark where mark.delivery = ${delivery} and mark.refused_ms is null)`;

const endOfWait = `max(delivery.ended_ms, coalesce(card_run.reopened_ms, 0), coalesce((select max(own.ended_ms) from ${messagesOfReminders("card_run.bot", sentOfRun("delivery.id"))} and own.ended_ms > delivery.ended_ms), 0))`;
const ofOtherRun = (delivery: string): string => `exists (select 1 from message as other where other.id = ${delivery}.message and other.run is not null and other.run <> card_run.id)`;

export function silentQuestions(database: DatabaseSync): readonly SilentQuestion[] {
  return database
    .prepare(
      `select card_run.id, card_run.bot, card_run.version, card_run.asked_ms, delivery.session, ${startOfRun} as began_ms, ${endOfWait} as ended_ms,
        exists (select 1 from delivery as present where present.bot = card_run.bot and present.state in ('sending', 'arrived') and ${ofOtherRun("present")}) as is_on_other
      from card_run join card on card.id = card_run.card join bot on bot.id = card_run.bot join delivery on delivery.id = ${lastOfRun()}
      where card_run.state = 'needs user' and card_run.question is null and ${checkOfRun} is null and card.place = 'doing' and bot.removing_ms is null and delivery.state = 'finished' order by card_run.id`,
    )
    .all()
    .map((row) => ({
      run: Number(row["id"]),
      bot: Number(row["bot"]),
      session: Number(row["session"]),
      question: Number(row["version"]),
      askedAtMilliseconds: Number(row["asked_ms"]),
      startedAtMilliseconds: Number(row["began_ms"]),
      endedAtMilliseconds: Number(row["ended_ms"]),
      isOnOtherCard: row["is_on_other"] === 1,
    }));
}

export function takeBackQuestion(database: DatabaseSync, { run, question }: SilentQuestion, nowMilliseconds: number): void {
  if (!silentQuestions(database).some((other) => other.run === run && other.question === question)) return;
  endQuestion(database, run);
  database.prepare("update card_run set reopened_ms = ? where id = ?").run(nowMilliseconds, run);
}

// A bot that set a reminder for itself in this wait comes back alone, so its run is silent only after the turn of the reminder. One in doubt holds nothing, or the run could stay silent for ever.
export function silentRuns(database: DatabaseSync): readonly SilentRun[] {
  return database
    .prepare(
      `select card_run.id, project.card_prefix, card.number, card_run.bot, bot.agent, bot.folder, session.conversation, delivery.mark,
        (select json_group_array(mark.text) from mark join delivery as later on later.id = mark.delivery where later.bot = card_run.bot and mark.sending_ms > delivery.sending_ms and ${ofOtherRun("later")}) as marks_of_others, delivery.id as delivery, delivery.session, message.run_part, ${worktreeBase} is not null as allows_worktree,
        (select max(turn_stop.asked_ms) from turn_stop where turn_stop.run = card_run.id and turn_stop.session = delivery.session and turn_stop.delivery is null and turn_stop.asked_ms >= delivery.ended_ms) as stopped_ms,
        ${startOfRun} as began_ms,
        ${endOfWait} as ended_ms
      from card_run join card on card.id = card_run.card join project on project.id = card.project join bot on bot.id = card_run.bot
      join delivery on delivery.id = ${lastOfRun()} join message on message.id = delivery.message left join session on session.id = delivery.session
      where card_run.state = 'open' and ${checkOfRun} is null and bot.removing_ms is null and delivery.state = 'finished'
        and not exists (select 1 from card_result where card_result.run = card_run.id and card_result.settled_ms is null)
        and not ${waitsForReminder("card_run.bot", sentOfRun("delivery.id"))}
        and not exists (select 1 from ${messagesOfReminders("card_run.bot", sentOfRun("delivery.id"))} and own.state in ('waiting', 'sending', 'arrived')) order by card_run.id`,
    )
    .all()
    .map((row) => ({
      run: Number(row["id"]),
      key: `${String(row["card_prefix"])}-${Number(row["number"])}`,
      bot: Number(row["bot"]),
      session: Number(row["session"]),
      delivery: Number(row["delivery"]),
      startedAtMilliseconds: Number(row["began_ms"]),
      endedAtMilliseconds: Number(row["ended_ms"]),
      stopAskedAtMilliseconds: typeof row["stopped_ms"] === "number" ? row["stopped_ms"] : null,
      wasReminded: row["run_part"] === "reminder",
      allowsWorktree: row["allows_worktree"] === 1,
      agent: String(row["agent"]),
      folder: String(row["folder"]),
      conversation: typeof row["conversation"] === "string" ? row["conversation"] : null,
      mark: String(row["mark"]),
      marksOfOthers: JSON.parse(String(row["marks_of_others"])) as readonly string[],
    }));
}

export function questionViewOf(database: DatabaseSync, session: number, run: number): Omit<QuestionView, "asks"> | null {
  const view = resultViewOf(database, session, run);
  if (!view) return null;
  const saved = database.prepare("select asked_ms, answered_in, state from card_run where id = ?").get(run);
  const { bot, openDelivery } = view;
  return {
    bot,
    run: view.run,
    turn: typeof saved?.["asked_ms"] === "number" && reachedAfter(database, bot, saved["asked_ms"]) !== null ? (openDelivery ?? reachedAfter(database, bot, saved["asked_ms"])) : null,
    hasNewResult: hasWaitingResult(database, run),
    wasAnsweredInThisTurn: saved?.["state"] === "open" && saved["answered_in"] !== null && saved["answered_in"] === openDelivery,
  };
}

export function saveAnswered(database: DatabaseSync, run: number, turn: number, nowMilliseconds: number): void {
  endQuestion(database, run);
  database.prepare("update card_run set answered_in = ?, answered_ms = ? where id = ?").run(turn, nowMilliseconds, run);
}

export const hasWaitingResult = (database: DatabaseSync, run: number): boolean => waitingResults(database).some((wait) => wait.run === run);
