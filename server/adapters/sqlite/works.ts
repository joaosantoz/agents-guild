import type { DatabaseSync, StatementSync } from "node:sqlite";
import { places } from "../../core/ports/board.ts";
import { deliveryStates } from "../../core/ports/deliveries.ts";
import { runReasons } from "../../core/ports/runs.ts";
import type { RunPart, RunState, SavedWork, WorkStore } from "../../core/ports/works.ts";
import { waitedCardReader } from "./card-waits.ts";
import { checkRows, checkRunReader } from "./check-runs.ts";
import { nextReminder } from "./own-reminders.ts";
import { hasWaitingResult, lastOfRun, sentOfRun, startOfRun } from "./results.ts";
import { openRunOf } from "./runs.ts";
import { lastWordsOf, longestInCard } from "./last-words.ts";
import { lastWrittenAfter } from "./written-after.ts";

const textOrNull = (value: unknown) => (typeof value === "string" ? value : null);
const numberOrNull = (value: unknown) => (typeof value === "number" ? value : null);

const lastRun = `(select max(shown.id) from card_run as shown where shown.card = card.id and not (shown.state = 'cancelled' and shown.reason in ('${runReasons.cancelledByUser}', '${runReasons.startedAgain}', '${runReasons.startTakenBack}')))`;

// The hour when a bot that ended its turn comes back to an open run. A turn that a message began ends the wait, and the terminal tells the other turns.
const comesBack = `case when card_run.state = 'open' and card_run.ended_ms is null and last.state = 'finished' and bot.removing_ms is null
    and not exists (select 1 from delivery as current where current.bot = card_run.bot and current.ended_ms is null and current.state in ('sending', 'arrived')) then ${nextReminder("card_run.bot", sentOfRun("last.id"))} end`;

const query = (runs: string, where: string) => `select card.id as card_id, card.number, card.place, card_run.*, (select max(id) from check_run where check_run.run = card_run.id) as last_check, bot.name, bot.removed_ms, card_result.text as question_text, run_wait.run is not null as waits,
    exists (select 1 from card_change where card_change.card = card.id and card_change.id > run_wait.last_change and card_change.field in ('title', 'details', 'done_when')) as has_changed,
    last.id as last_id, last.state as last_state, last.session as last_session, last.ended_ms as last_ended, coalesce(last_message.run_part, 'answer') as run_part,
    ${startOfRun} as began_ms, ${comesBack} as comes_back_ms,
    (select min(coalesce(mark.arrived_ms, mark.sending_ms)) from mark where mark.refused_ms is null and mark.delivery = ${lastOfRun("'card', 'answer'")}) as received_ms
  from ${runs}
    join bot on bot.id = card_run.bot left join card_result on card_result.id = card_run.question
    left join run_wait on run_wait.run = card_run.id and run_wait.let_go_ms is null
    left join delivery as last on last.id = ${lastOfRun()} left join message as last_message on last_message.id = last.message
  where ${where} order by card.number`;

const isShown = "card.removed_ms is null and (last.id is not null or run_wait.run is not null)";

export function createWorkStore(database: DatabaseSync): WorkStore {
  const checkRunOf = checkRunReader(database);
  const waitedCardsOf = waitedCardReader(database);
  const nameOf = database.prepare("select name from bot where id = ?");

  function workOf(row: Readonly<Record<string, unknown>>): SavedWork {
    const run = Number(row["id"]);
    const endedAtMilliseconds = numberOrNull(row["ended_ms"]);
    return {
      card: Number(row["number"]),
      place: places.find((place) => place === row["place"]) ?? "backlog",
      run,
      bot: { id: Number(row["bot"]), name: String(row["name"]), isRemoved: row["removed_ms"] !== null },
      startedBy: typeof row["started_by"] === "number" ? { id: row["started_by"], name: String(nameOf.get(row["started_by"])?.["name"]) } : null,
      state: row["is_wait"] === 1 ? "waiting" : (String(row["state"]) as RunState),
      canCancel: endedAtMilliseconds === null && (openRunOf(database, Number(row["card_id"]))?.canCancel ?? false),
      result: textOrNull(row["result_text"]),
      reason: textOrNull(row["reason"]),
      endedAtMilliseconds,
      question: { number: Number(row["version"]), text: textOrNull(row["question_text"]), askedAtMilliseconds: Number(row["asked_ms"]), hasNewerResult: endedAtMilliseconds === null && hasWaitingResult(database, run), written: row["state"] === "needs user" ? lastWrittenAfter(database, Number(row["bot"]), Number(row["asked_ms"])) : null, lastWords: row["state"] === "needs user" && row["question"] === null ? lastWordsOf(database, row["silent_in"], longestInCard) : null },
      startedAtMilliseconds: Number(row["began_ms"]),
      receivedAtMilliseconds: Number(row["received_ms"]),
      comesBackAtMilliseconds: numberOrNull(row["comes_back_ms"]),
      hadCheckAtStart: row["check_at_start"] !== null,
      check: typeof row["last_check"] === "number" ? checkRunOf(row["last_check"]) : null,
      waitsFor: row["waits"] === 1 && endedAtMilliseconds === null ? waitedCardsOf(Number(row["card_id"])) : [],
      waitsSinceMilliseconds: typeof row["continues"] === "number" ? Number(row["started_ms"]) : null,
      changedAfterStart: row["has_changed"] === 1,
      last: row["last_id"] === null ? null : {
        delivery: Number(row["last_id"]),
        part: String(row["run_part"]) as RunPart,
        state: deliveryStates.find((state) => state === row["last_state"]) ?? "finished",
        session: numberOrNull(row["last_session"]),
        endedAtMilliseconds: Number(row["last_ended"]),
      },
    };
  }

  // Prepared on the first use, so a database of an older version also opens.
  function lazily(sql: string): () => StatementSync {
    let statement: StatementSync | null = null;
    return () => (statement ??= database.prepare(sql));
  }

  const inProject = lazily(query(`card join card_run on card_run.id = ${lastRun}`, `${isShown} and card.project = ?1 and (?2 is null or card.number in (select value from json_each(?2)))`));
  // An open run is always the last one of its card.
  const open = lazily(query("card_run join card on card.id = card_run.card", `${isShown} and card_run.ended_ms is null`));
  const asked = lazily(query("card_run join card on card.id = card_run.card", "last.id is not null and card_run.bot = ?1 and card_run.id in (select value from json_each(?2))"));

  const doneWithCheck = database.prepare("select card.number from card join card_check on card_check.id = (select max(id) from card_check where card = card.id) where card.project = ? and card.place = 'done' and card.removed_ms is null and card_check.command is not null");

  return {
    oldProcesses: checkRows(database).oldProcesses,
    doneWithCheck: (project) => doneWithCheck.all(project).map(({ number }) => Number(number)),
    runs: (bot, runs) => asked().all(bot, JSON.stringify(runs)).map(workOf),
    works: (of) => (of === "open" ? open().all() : inProject().all(of.project, of.cards ? JSON.stringify(of.cards) : null)).map(workOf),
  };
}
