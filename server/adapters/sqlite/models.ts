import type { DatabaseSync, SQLInputValue, SQLOutputValue, StatementSync } from "node:sqlite";
import type { AcceptedWorks, BeforeClosing, ChangeEnd, ChangeStep, ChosenModel, FailureReason, ModelAndEffort, ModelState, ModelStore, NewModelChange, SavedModelChange } from "../../core/ports/models.ts";
import { cancelIfUserChanged, cancelWithoutPermission, createBotModelChanges, lastChoice, undoneUntil } from "./bot-model-changes.ts";
import { inTransaction } from "./rows.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

const steps: readonly ChangeStep[] = ["waiting", "asking", "closing", "opening"];
const reasons: Readonly<Record<FailureReason, string>> = { noAnswer: "no answer", limitReached: "limit", agentError: "agent error", notClosed: "not closed", notOpened: "not opened" };
const accepted: Readonly<Record<AcceptedWorks["kind"], string>> = { wait: "wait", stop: "stop", stopNotKnown: "stop not known" };
const numberOrNull = (value: SQLOutputValue | undefined) => (typeof value === "number" ? value : null);
const textOrNull = (value: SQLOutputValue | undefined) => (typeof value === "string" ? value : null);
const keyOf = <Key extends string>(names: Readonly<Record<Key, string>>, value: SQLOutputValue | undefined): Key => {
  const found = (Object.keys(names) as Key[]).find((key) => names[key] === value);
  if (!found) throw new Error("A change of model has a value that isn't known");
  return found;
};

function pairIn(model: SQLOutputValue | undefined, effort: SQLOutputValue | undefined): ModelAndEffort | null {
  return typeof model === "string" ? { model, effort: textOrNull(effort) } : null;
}

function choiceIn(row: Row | undefined): ChosenModel | null {
  const [model, effort] = [textOrNull(row?.["model"]), textOrNull(row?.["effort"])];
  return model !== null && effort !== null ? { model, effort } : null;
}

export function acceptedIn(row: Row): AcceptedWorks {
  const kind = keyOf(accepted, row["accepts"]);
  const keys: readonly string[] = JSON.parse(String(row["works"]));
  return kind === "stop" ? { kind, keys } : { kind };
}

function endIn(row: Row): ChangeEnd {
  const words = textOrNull(row["words"]);
  if (row["state"] === "refused") return { kind: "refused", words };
  return row["state"] === "failed" ? { kind: "failed", reason: keyOf(reasons, row["reason"]), words } : { kind: "done" };
}

function changeOf(row: Row): SavedModelChange {
  const step = steps.find((one) => one === row["state"]);
  return {
    id: Number(row["id"]),
    bot: Number(row["bot"]),
    to: { model: String(row["model"]), effort: String(row["effort"]) },
    from: pairIn(row["from_model"], row["from_effort"]),
    accepts: acceptedIn(row),
    closes: numberOrNull(row["closes"]),
    opens: numberOrNull(row["opens"]),
    answeredAtMilliseconds: numberOrNull(row["answered_ms"]),
    askedAtMilliseconds: Number(row["asked_ms"]),
    stepAtMilliseconds: Number(row["step_ms"]),
    isHidden: row["hidden_ms"] !== null,
    by: row["author"] === null ? null : { bot: Number(row["author"]), name: String(row["author_name"]), reason: String(row["author_reason"]), replacesUser: row["replaces_user"] === 1 },
    ...(step ? { kind: step } : { ...endIn(row), endedAtMilliseconds: Number(row["ended_ms"]) }),
  };
}

const rowsOfChanges = "select model_change.*, (select author_bot.name from bot as author_bot where author_bot.id = model_change.author) as author_name from model_change";
const found = (row: Row | undefined) => (row ? changeOf(row) : null);

// A restored copy cancels what was open. A choice that no bot had started with yet goes back.
export function cancelModelChanges(database: DatabaseSync, nowMilliseconds: number): void {
  database.exec("update bot set (model, effort) = (select chosen_model, chosen_effort from model_change where bot = bot.id and state = 'opening') where id in (select bot from model_change where state = 'opening')");
  database.prepare("update model_change set state = 'cancelled', ended_ms = ? where ended_ms is null").run(nowMilliseconds);
}

export function createModelStore(database: DatabaseSync): ModelStore {
  // Every state that the page receives reads these for each bot, and preparing them took most of that time.
  const prepared = new Map<string, StatementSync>();
  function statement(sql: string): StatementSync {
    const known = prepared.get(sql) ?? database.prepare(sql);
    prepared.set(sql, known);
    return known;
  }
  const one = (sql: string, ...values: readonly SQLInputValue[]) => statement(sql).get(...values);
  const all = (sql: string, ...values: readonly SQLInputValue[]) => statement(sql).all(...values);
  const change = (sql: string, ...values: readonly SQLInputValue[]) => Number(statement(sql).run(...values).changes);

  function before(bot: number): BeforeClosing {
    const session = one("select id, held from session where bot = ? and ended_ms is null", bot);
    const id = numberOrNull(session?.["id"]);
    const open = all("select state from delivery where bot = ? and ended_ms is null and state <> 'waiting' and session = ?", bot, id);
    const isOn = one("select 1 from bot where id = ? and is_on = 1 and removing_ms is null", bot) !== undefined;
    return { isOn, hasOpenDelivery: open.length > 0 || one("select 1 from early_try where bot = ? and ended_ms is null", bot) !== undefined, isInDoubt: open.some(({ state }) => state === "unconfirmed") || session?.["held"] === "unconfirmed message", held: textOrNull(session?.["held"]), session: id };
  }

  const lastOf = (bot: number, where: string) => one(`${rowsOfChanges} where bot = ? and ${where} order by id desc limit 1`, bot);

  // Most of the time the last change that ended is also the last one done and the last choice.
  function endedOf(bot: number): Pick<ModelState, "last" | "lastDone" | "undoneUntilMilliseconds"> {
    const last = lastOf(bot, "ended_ms is not null and state <> 'cancelled'");
    const isDone = last?.["state"] === "done";
    const choice = !last || isDone || last["author"] === null ? last : one(lastChoice, bot);
    return { last: found(last), lastDone: found(!last || isDone ? last : lastOf(bot, "state = 'done'")), undoneUntilMilliseconds: undoneUntil(choice) };
  }

  function insert({ request, bot, to, from, accepts, undoes }: NewModelChange, nowMilliseconds: number): number {
    const row = choiceIn(one("select model, effort from bot where id = ?", bot));
    const { lastInsertRowid } = database
      .prepare("insert into model_change (bot, request, undoes, model, effort, from_model, from_effort, chosen_model, chosen_effort, accepts, works, asked_ms, step_ms) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?12, ?12)")
      .run(bot, request, undoes, to.model, to.effort, from?.model ?? null, from?.effort ?? null, row?.model ?? null, row?.effort ?? null, accepted[accepts.kind], JSON.stringify(accepts.kind === "stop" ? accepts.keys : []), nowMilliseconds);
    return Number(lastInsertRowid);
  }

  const goBack = (id: number) => change("update bot set (model, effort) = (select chosen_model, chosen_effort from model_change where id = ?1) where id = (select bot from model_change where id = ?1 and state = 'opening')", id);

  return {
    ...createBotModelChanges(database),

    state: (bot) => {
      const row = one("select model, effort from bot where id = ? and removed_ms is null", bot);
      if (!row) return null;
      const used = one("select used_model, used_effort from session where bot = ? order by id desc limit 1", bot);
      return { chosen: choiceIn(row), used: pairIn(used?.["used_model"], used?.["used_effort"]), open: found(lastOf(bot, "ended_ms is null")), ...endedOf(bot) };
    },

    open: () => all(`${rowsOfChanges} join bot on bot.id = model_change.bot where ended_ms is null and removed_ms is null order by model_change.id`).map(changeOf),

    byId: (id) => found(one(`${rowsOfChanges} where id = ?`, id)),

    byRequest: (request) => {
      const row = one(`${rowsOfChanges} where request = ?`, request);
      if (!row) return null;
      const { id, bot, to, from, accepts } = changeOf(row);
      return { id, request, bot, to, from, accepts, undoes: numberOrNull(row["undoes"]) };
    },

    begin: (asked, nowMilliseconds) =>
      inTransaction(database, () => {
        if (one("select 1 from model_change where bot = ? and state in ('asking', 'closing', 'opening')", asked.bot)) return { kind: "changing" };
        change("update model_change set state = 'cancelled', ended_ms = ? where bot = ? and state = 'waiting'", nowMilliseconds, asked.bot);
        return { kind: "saved", id: insert(asked, nowMilliseconds) };
      }),

    before,

    step: (id, from, to, canGo, nowMilliseconds) =>
      inTransaction(database, () => {
        const row = one("select bot from model_change where id = ? and state = ?", id, from);
        if (!row || (to !== "waiting" && cancelIfUserChanged(database, id, nowMilliseconds))) return false;
        const seen = before(Number(row["bot"]));
        if (!canGo(seen)) return false;
        const isTaken = change("update model_change set step_ms = case when state = ?1 then step_ms else ?2 end, state = ?1, closes = case when ?1 = 'closing' then ?3 else closes end where id = ?4", to, nowMilliseconds, seen.session, id) > 0;
        if (to === "waiting") cancelWithoutPermission(database, nowMilliseconds);
        return isTaken;
      }),

    answered: (id, nowMilliseconds) => void change("update model_change set answered_ms = ? where id = ? and ended_ms is null", nowMilliseconds, id),

    willClose: (id, session) => void change("update model_change set closes = ? where id = ? and ended_ms is null", session, id),

    askedToClose: (session) => one("select 1 from model_change where closes = ?", session) !== undefined,

    sessionClosed: (id, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!change("update model_change set state = 'opening', step_ms = ? where id = ? and state = 'closing'", nowMilliseconds, id)) return false;
        change("update session set ended_ms = ?1 where id = (select closes from model_change where id = ?2) and ended_ms is null", nowMilliseconds, id);
        change("update bot set (model, effort) = (select model, effort from model_change where id = ?1) where id = (select bot from model_change where id = ?1)", id);
        return true;
      }),

    chooseForStart: (id, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!change("update model_change set state = 'opening', step_ms = ? where id = ? and state = 'asking'", nowMilliseconds, id)) return false;
        return change("update bot set (model, effort) = (select model, effort from model_change where id = ?1) where id = (select bot from model_change where id = ?1)", id) > 0;
      }),

    usedBefore: (id, { model, effort }) => void change("update model_change set from_model = ?1, from_effort = ?2 where id = ?3 and state = 'opening' and from_model is null and (model <> ?1 or effort is not ?2)", model, effort, id),

    toPutBack: (bot) => choiceIn(one("select from_model as model, from_effort as effort from model_change where bot = ?1 and state = 'failed' and reason = ?2 and opens = (select max(id) from session where bot = ?1)", bot, reasons.notOpened)),

    waitAgain: (id, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!one("select 1 from model_change where id = ? and state = 'opening' and closes is null and opens is null", id)) return false;
        goBack(id);
        change("update model_change set state = 'waiting', step_ms = ? where id = ?", nowMilliseconds, id);
        cancelWithoutPermission(database, nowMilliseconds);
        return true;
      }),

    end: (id, end, nowMilliseconds) =>
      inTransaction(database, () => {
        if (end.kind !== "done") goBack(id);
        const words = end.kind === "done" ? null : end.words;
        return change("update model_change set state = ?, reason = ?, words = ?, ended_ms = ? where id = ? and ended_ms is null", end.kind, end.kind === "failed" ? reasons[end.reason] : null, words, nowMilliseconds, id) > 0;
      }),

    cancel: (id, nowMilliseconds) =>
      inTransaction(database, () => {
        if (change("update model_change set state = 'cancelled', ended_ms = ? where id = ? and state = 'waiting'", nowMilliseconds, id)) return "cancelled";
        const row = one("select state from model_change where id = ?", id);
        if (!row) return "notFound";
        return steps.some((step) => step === row["state"]) ? "changing" : "replaced";
      }),

    hide: (id, nowMilliseconds) => {
      const row = one("select id = (select max(other.id) from model_change as other where other.bot = model_change.bot and state <> 'cancelled') as is_last, ended_ms from model_change where id = ?", id);
      if (!row) return "notFound";
      if (row["is_last"] !== 1 || row["ended_ms"] === null) return "replaced";
      change("update model_change set hidden_ms = coalesce(hidden_ms, ?) where id = ?", nowMilliseconds, id);
      return "hidden";
    },
  };
}
