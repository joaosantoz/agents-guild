import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import { type EndedCheckView, type HowItEnded, type LastCheck, notRunReasons, type SavedCheckRun } from "../../core/ports/check-runs.ts";
import type { WorktreePlace } from "../../core/ports/check-worktrees.ts";
import type { OpenRun } from "../../core/ports/runs.ts";
import { placeInHistory } from "./history.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

const { afterChange, step } = placeInHistory("check_run.card");

const numberOrNull = (value: SQLOutputValue | undefined) => (typeof value === "number" ? value : null);

export const checkOfRun = "(select case when check_run.ended_ms is null then 'open' when check_run.was_returned = 0 and card_run.state = 'needs user' then 'needs user' end from check_run where check_run.run = card_run.id order by check_run.id desc limit 1)";

// From the result until the Check passes, or until its failure leaves the queue of the bot.
export const isInCheck = `(${checkOfRun} is not null or exists (select 1 from message join delivery on delivery.message = message.id where message.id = (select max(id) from message where run = card_run.id and run_part = 'check')
  and delivery.state = 'waiting' and not exists (select 1 from mark where mark.delivery in (select id from delivery as sent where sent.message = message.id) and mark.refused_ms is null)))`;

// The folder of the Check that the card had at the start, if the user allowed a worktree for it.
export const worktreeBase = "(select folder from card_check where card_check.id = card_run.check_at_start and card_check.allows_worktree = 1)";

const placed = "coalesce(card_result.worktree, card_check.folder) as folder, card_result.worktree is not null as is_worktree";

export const worktreeOf = (row: Row | undefined): WorktreePlace | null => (typeof row?.["worktree"] === "string" ? { folder: row["worktree"], identity: String(row["worktree_identity"]) } : null);

export const checkStateOf = (value: SQLOutputValue | undefined): OpenRun["check"] => (value === "open" || value === "needs user" ? value : null);

export function howItEnded(row: Row): HowItEnded {
  const { state, ending } = row;
  if (state === "passed" || state === "cut" || state === "stopped") return { state };
  if (state === "failed" && ending === "time limit") return { state, ending };
  if (state === "failed" && (ending === "exit code" || ending === "signal")) return { state, ending, code: Number(row["code"]) };
  const reason = notRunReasons.find((one) => one === ending);
  if (state !== "did not run" || !reason) throw new Error("A Check ended in a way that isn't known");
  return { state, ending: reason };
}

export function saveCheckRun(database: DatabaseSync, { run, check, result, isByUser }: { readonly run: number; readonly check: number; readonly result: number; readonly isByUser: boolean }, nowMilliseconds: number): void {
  database.prepare("insert into check_run (run, card, saved_check, result, is_by_user, created_ms) select id, card, ?, ?, ?, ? from card_run where id = ?").run(check, result, Number(isByUser), nowMilliseconds, run);
}

export function saveEnd(database: DatabaseSync, id: number, how: HowItEnded, { output, wasReturned, by }: { readonly output: string; readonly wasReturned: boolean; readonly by: "user" | "app" }, nowMilliseconds: number): void {
  database
    .prepare(
      `update check_run set state = ?2, ending = ?3, code = ?4, output = ?5, was_returned = ?6, ended_by = ?7, ended_ms = ?8, version = version + 1, after_change = ${afterChange}, step = ${step} where id = ?1 and ended_ms is null`,
    )
    .run(id, how.state, "ending" in how ? how.ending : null, "code" in how ? how.code : null, output, Number(wasReturned), by, nowMilliseconds);
}

// The end of a run ends its Check too. The one who runs the command sees it here, and ends the command.
export function endChecksOf(database: DatabaseSync, runs: string, id: number | null, by: "user" | "app" | "bot", nowMilliseconds: number): void {
  const open: readonly Row[] = database.prepare(`select check_run.id from check_run join card_run on card_run.id = check_run.run where check_run.ended_ms is null and card_run.ended_ms is null and ${runs}`).all(id);
  open.forEach((row) => saveEnd(database, Number(row["id"]), { state: by === "user" ? "stopped" : "cut" }, { output: "", wasReturned: false, by: by === "user" ? "user" : "app" }, nowMilliseconds));
}

const failures = "(select count(*) from check_run as other where other.run = check_run.run and other.state = 'failed' and other.id < check_run.id)";

export function runningCheck(database: DatabaseSync, id: number): (Omit<EndedCheckView, "card"> & { readonly card: number }) | null {
  const row = database
    .prepare(
      `select check_run.run, check_run.card, check_run.is_by_user, card.number, project.card_prefix, card_check.command, ${placed}, ${worktreeBase} is not null as allows_worktree, card_result.text, ${failures} as failures
      from check_run join card_run on card_run.id = check_run.run join card on card.id = check_run.card join project on project.id = card.project join card_check on card_check.id = check_run.saved_check join card_result on card_result.id = check_run.result
      where check_run.id = ? and check_run.state = 'running'`,
    )
    .get(id);
  if (!row) return null;
  return {
    key: `${String(row["card_prefix"])}-${Number(row["number"])}`,
    run: Number(row["run"]),
    card: Number(row["card"]),
    command: String(row["command"]),
    folder: String(row["folder"]),
    isWorktree: row["is_worktree"] === 1,
    allowsWorktree: row["allows_worktree"] === 1,
    result: String(row["text"]),
    isByUser: row["is_by_user"] === 1,
    earlierFailures: Number(row["failures"]),
  };
}

export function checkRunReader(database: DatabaseSync): (id: number) => SavedCheckRun | null {
  const query = database.prepare(
    `select check_run.*, card_check.command, ${placed}, card_result.text, ${failures} + (check_run.state = 'failed') as failures
    from check_run join card_check on card_check.id = check_run.saved_check join card_result on card_result.id = check_run.result where check_run.id = ?`,
  );
  return (id) => {
    const row = query.get(id);
    return row ? savedCheckRunOf(row) : null;
  };
}

function savedCheckRunOf(row: Row): SavedCheckRun {
  return {
    card: Number(row["card"]),
    check: Number(row["saved_check"]),
    command: String(row["command"]),
    folder: String(row["folder"]),
    isWorktree: row["is_worktree"] === 1,
    how: row["ended_ms"] === null ? null : howItEnded(row),
    result: String(row["text"]),
    isByUser: row["is_by_user"] === 1,
    wasReturned: row["was_returned"] === 1,
    startedAtMilliseconds: numberOrNull(row["started_ms"]),
    endedAtMilliseconds: numberOrNull(row["ended_ms"]),
    left: numberOrNull(row["left_open"]),
    output: String(row["output"]),
    failures: Number(row["failures"]),
  };
}

// What the last run of a card left for the next one, unless its bot already received it.
export function lastCheckOf(database: DatabaseSync, card: number): LastCheck | null {
  const row = database
    .prepare(
      `select check_run.*, card_check.command, ${placed}, card_result.text, card_run.bot from check_run join card_run on card_run.id = check_run.run join card_check on card_check.id = check_run.saved_check join card_result on card_result.id = check_run.result
      where check_run.id = (select max(id) from check_run where run = (select max(id) from card_run where card = ?)) and check_run.ended_ms is not null and check_run.was_returned = 0 and check_run.state <> 'passed'`,
    )
    .get(card);
  return row ? { how: howItEnded(row), command: String(row["command"]), folder: String(row["folder"]), isWorktree: row["is_worktree"] === 1, output: String(row["output"]), result: String(row["text"]), bot: Number(row["bot"]) } : null;
}

const lineOf = (row: Row) => ({ id: Number(row["id"]), card: Number(row["card"]), folder: String(row["folder"]) });

export function checkRows(database: DatabaseSync) {
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
  const joined = `select check_run.*, ${placed}, card_check.folder as base, card_result.worktree, card_result.worktree_identity from check_run join card_check on card_check.id = check_run.saved_check join card_result on card_result.id = check_run.result`;

  return {
    waitingChecks: () => all(`${joined} where check_run.state = 'waiting' order by check_run.id`).map((row) => ({ ...lineOf(row), base: String(row["base"]), worktree: worktreeOf(row) })),
    runningChecks: () => all("select id from check_run where state = 'running' order by id").map(({ id }) => Number(id)),
    oldProcesses: () =>
      all(`${joined} where check_run.ended_ms is not null and process_number is not null and is_process_gone = 0 order by check_run.id`).map((row) => ({ ...lineOf(row), process: { number: Number(row["process_number"]), startedAt: String(row["process_start"]) } })),
    processGone: (check: number) => void database.prepare("update check_run set is_process_gone = 1 where id = ?").run(check),
  };
}
