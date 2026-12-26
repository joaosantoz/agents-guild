import { conflictsOfCard } from "./card-conflicts.ts";
import { randomUUID } from "node:crypto";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { type BoardCaller, type BoardStore, type BotPresence, type Caller, type Card, cardFields, type CardChange, type CardCreation, type CardKey, cardKinds, type CardEpicWrite, type CardFilter, type CardLine, type CardView, type CardWrite, changeSources, type Epic, type EpicWrite, places, priorities, type RunStart, type StartView } from "../../core/ports/board.ts";
import { runCancelledByUser, type RunEnd, type RunRules, runStartTakenBack } from "../../core/ports/runs.ts";
import type { LastWords } from "../../core/ports/works.ts";
import type { Author } from "../../core/ports/deliveries.ts";
import { normalName } from "../../core/ports/names.ts";
import type { AnsweredToClose, AnswerToSend, Ending, ResultStore, ResultToSave } from "../../core/ports/results.ts";
import type { CheckRunStore } from "../../core/ports/check-runs.ts";
import type { BotStartView, SavedStarts } from "../../core/ports/bot-starts.ts";
import type { LastOrder, OperatorChange } from "../../core/ports/bot-orders.ts";
import type { Deliveries } from "./deliveries.ts";
import { checkOf } from "./card-checks.ts";
import { cardIdOf, namedWait, saveWaitChange, waitedCardReader } from "./card-waits.ts";
import { checkRows, lastCheckOf, runningCheck, saveCheckRun, saveEnd, worktreeBase, worktreeOf } from "./check-runs.ts";
import { joinedHistory, placeInHistory } from "./history.ts";
import { inTransaction } from "./rows.ts";
import { askUser as saveQuestion, cancelReminders, endQuestion, hasWaitingResult, marksAfterResult, openResult, questionOf, questionViewOf, resultViewOf, saveAnswered, saveEnding, type SavedResult, saveResult, silentQuestions, silentRuns, takeBackQuestion, waitingResults } from "./results.ts";
import { startAndStopBots } from "./sessions.ts";
import { cancelWithoutPermission, changeModels } from "./bot-model-changes.ts";
import { organizeTheTeam } from "./team-changes.ts";
import { createUserApprovals, recordApprovals } from "./user-approvals.ts";
import { endedRunsOf, type NewRun, nextRun, openRunOf, type SavedRun, saveRun, savedRun, saveRunMessage } from "./runs.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;
type Value = string | number | null;

const manageBoard = "manage the board";
const startCards = "start cards";
const numberOrNull = (value: SQLOutputValue | undefined) => (typeof value === "number" ? value : null);
const textOrNull = (value: SQLOutputValue | undefined) => (typeof value === "string" ? value : null);
const oneOf = <Known extends string>(known: readonly Known[], value: SQLOutputValue | undefined): Known | null => known.find((item) => item === value) ?? null;

function required<Known>(value: Known | null, name: string): Known {
  if (value === null) throw new Error(`The board has a value that isn't known in ${name}`);
  return value;
}

function authorOf(kind: SQLOutputValue | undefined, bot: SQLOutputValue | undefined): Author {
  if (kind === "bot") return { kind, bot: Number(bot) };
  return { kind: kind === "user" ? "user" : "app" };
}

const changeOf = (row: Row): CardChange => ({
  source: required(oneOf(changeSources, row["source"]), "source"),
  id: Number(row["id"]),
  author: authorOf(row["author"], row["author_bot"]),
  field: required(oneOf(cardFields, row["field"]), "field"),
  previous: textOrNull(row["previous"]),
  value: textOrNull(row["value"]),
  reason: textOrNull(row["reason"]),
  createdAtMilliseconds: Number(row["created_ms"]),
  ...(typeof row["run_bot"] === "number" ? { runBot: row["run_bot"] } : {}),
  ...(typeof row["started_by"] === "number" ? { startedBy: row["started_by"] } : {}),
  ...(typeof row["reviewer"] === "number" ? { reviewer: row["reviewer"] } : {}),
});

const sharedOf = (row: Row): Omit<CardLine, "approval"> => ({
  project: Number(row["project"]),
  number: Number(row["number"]),
  title: String(row["title"]),
  place: required(oneOf(places, row["place"]), "place"),
  isFixed: row["is_fixed"] === 1,
  priority: oneOf(priorities, row["priority"]),
  kind: oneOf(cardKinds, row["kind"]),
  bot: numberOrNull(row["bot"]),
  createdBy: numberOrNull(row["created_by"]),
  ideaOf: numberOrNull(row["idea_of"]),
  epic: numberOrNull(row["epic"]),
  version: Number(row["version"]),
});

const placesIn = ({ place, isDone }: CardFilter) => places.filter((each) => (place === undefined || each === place) && (isDone === undefined || isDone === (each === "done")));

const isCreation = (decision: { readonly kind: string }): decision is CardCreation => decision.kind === "create";
const isEpicWrite = (decision: { readonly kind: string }): decision is EpicWrite => ["createEpic", "renameEpic", "removeEpic"].includes(decision.kind);
const isCardEpicWrite = (decision: { readonly kind: string }): decision is CardEpicWrite => decision.kind === "putInEpic";
const isStart = (decision: { readonly kind: string }): decision is RunStart => decision.kind === "startRun";
const isWrite = (decision: { readonly kind: string }): decision is CardWrite => decision.kind === "write";

const isResultToSave = (decision: { readonly kind: string }): decision is ResultToSave => decision.kind === "save";
const isRunAgain = (decision: { readonly kind: string }): decision is { readonly kind: "runAgain"; readonly check: number } => decision.kind === "runAgain";
const isAnsweredToClose = (decision: { readonly kind: string }): decision is AnsweredToClose => decision.kind === "close";
const isAnswerToSend = (decision: { readonly kind: string }): decision is AnswerToSend => decision.kind === "send";

const cardColumns = "card.*, card_epic.epic";
// The long texts stay out, because the order of many cards would carry them too.
const lineColumns = "card.id, card.project, card.number, card.title, card.place, card.is_fixed, card.priority, card.kind, card.bot, card.created_by, card.idea_of, card.version, card.approval, card_epic.epic";
const cardTables = "card left join card_epic on card_epic.card = card.id";
const changeColumns = "'change' as source, card_change.*";

const changedSince = "card_change.card = card.id and card_change.id > card.approval and card_change.field in ('title', 'details', 'done_when')";

function endingOf({ isLate, isInCheck }: SavedResult, ending: Ending): Ending {
  if (ending.kind !== "counted") return ending;
  if (isInCheck) return { kind: "dropped", reason: "the Check of an earlier result decides" };
  return isLate ? { kind: "replaced" } : ending;
}

// The cards that wait for one that changed, or the only one whose list changed.
type Freed = { readonly waited: number } | { readonly waiting: number };

export function createBoardStore(database: DatabaseSync, { userCalls, endRun, tellStarters }: Pick<Deliveries, "userCalls" | "endRun" | "tellStarters">, rules: Pick<RunRules, "letGo" | "goBack" | "endNotStarted">): BoardStore & ResultStore & CheckRunStore & { readonly letGo: (of: Freed, nowMilliseconds: number) => void; readonly takeStartsBack: (bot: number, nowMilliseconds: number) => void; readonly giveUpLostStarts: (nowMilliseconds: number) => boolean } {
  const waitedCardsOf = waitedCardReader(database);
  const records = createUserApprovals(database);
  const askUser = (id: number, result: number | null, nowMilliseconds: number, lastWords: LastWords | null = null) => {
    saveQuestion(database, id, result, nowMilliseconds, lastWords);
    tellStarters(nowMilliseconds);
  };
  const one = (sql: string, ...values: readonly Value[]) => database.prepare(sql).get(...values);
  const all = (sql: string, ...values: readonly Value[]) => database.prepare(sql).all(...values);
  const run = (sql: string, ...values: readonly Value[]) => database.prepare(sql).run(...values);
  const rowOf = ({ project, number }: CardKey) => one(`select ${cardColumns} from ${cardTables} where card.project = ? and card.number = ? and card.removed_ms is null`, project, number);

  function approvalOf(row: Row): Card["approval"] {
    const given = one(`select ${changeColumns} from card_change where id = ?`, numberOrNull(row["approval"]));
    if (!given) return null;
    const { id, author, createdAtMilliseconds } = changeOf(given);
    const recorded = records.recordOf(id);
    return { author: recorded ? { kind: "user" } : author, createdAtMilliseconds, ...(recorded && { recorded }), changedSince: all(`select ${changeColumns} from card join card_change on ${changedSince} where card.id = ? order by card_change.id`, Number(row["id"])).map(changeOf) };
  }

  function cardOf(row: Row): Card {
    const waitingApproval = records.waitingOf(Number(row["id"]));
    return { ...sharedOf(row), details: String(row["details"]), doneWhen: String(row["done_when"]), approval: approvalOf(row), ...(waitingApproval && { waitingApproval }) };
  }

  function card(key: CardKey): Card | null {
    const row = rowOf(key);
    return row ? cardOf(row) : null;
  }

  const isAllowed = (bot: number, permission: string): boolean => one("select 1 from permission where bot = ? and name = ?", bot, permission) !== undefined;

  const setPermission = (bot: number, name: string, isGiven: boolean, nowMilliseconds: number): OperatorChange =>
    inTransaction(database, () => {
      const saved = one("select removing_ms from bot where id = ? and removed_ms is null", bot);
      if (!saved) return "notFound";
      if (isGiven && saved["removing_ms"] !== null) return "botBeingRemoved";
      if (isGiven) run("insert into permission (bot, name, given_ms) values (?, ?, ?) on conflict do nothing", bot, name, nowMilliseconds);
      if (!isGiven) run("delete from permission where bot = ? and name = ?", bot, name);
      if (!isGiven && name === changeModels) cancelWithoutPermission(database, nowMilliseconds);
      return "changed";
    });

  function lastOrderOf(bot: number): LastOrder | null {
    const row = one("select bot_order.kind, bot_order.bot, bot_order.created_ms, other.name from bot_order join bot as other on other.id = bot_order.bot where bot_order.author = ? order by bot_order.id desc limit 1", bot);
    return row ? { kind: row["kind"] === "start" ? "start" : "stop", on: { bot: Number(row["bot"]), name: String(row["name"]) }, atMilliseconds: Number(row["created_ms"]) } : null;
  }

  function callerIn(project: number, caller: Caller): BoardCaller | null {
    if (caller.kind === "user") return caller;
    if (!one("select 1 from bot where id = ? and project = ? and removed_ms is null", caller.bot, project)) return null;
    return { ...caller, managesBoard: isAllowed(caller.bot, manageBoard) };
  }

  const presenceIn = (project: number) => (bot: number): BotPresence => {
    const row = one("select removing_ms, archived_ms from bot where id = ? and project = ? and removed_ms is null", bot, project);
    if (!row) return "missing";
    if (row["removing_ms"] !== null) return "beingRemoved";
    return row["archived_ms"] === null ? "present" : "archived";
  };

  const columnOf = (project: number): CardView["column"] => (place) =>
    all("select number, is_fixed from card where project = ? and place = ? and removed_ms is null order by position, id", project, place).map((row) => ({ number: Number(row["number"]), isFixed: row["is_fixed"] === 1 }));

  const epicsOf = (project: number): readonly Epic[] =>
    all(
      `select epic.id, epic.name, count(card.id) as card_count, count(card.id) filter (where card.place = 'done') as done_count
      from epic left join card_epic on card_epic.epic = epic.id left join card on card.id = card_epic.card and card.removed_ms is null
      where epic.project = ? and epic.removed_ms is null group by epic.id`,
      project,
    )
      .map((row) => ({ id: Number(row["id"]), name: String(row["name"]), cardCount: Number(row["card_count"]), doneCount: Number(row["done_count"]) }))
      .toSorted((epic, other) => epic.name.localeCompare(other.name, "en"));

  const placeOfOne = placeInHistory("?1");
  const placeOfEach = placeInHistory("card_epic.card");

  function putInEpic(id: number, project: number, caller: Caller, epic: number | null, nowMilliseconds: number): void {
    run(
      `insert into card_epic_change (card, project, author, author_bot, previous, value, after_change, step, created_ms)
      values (?1, ?2, ?3, ?4, (select epic.name from card_epic join epic on epic.id = card_epic.epic where card_epic.card = ?1), (select name from epic where id = ?5), ${placeOfOne.afterChange}, ${placeOfOne.step}, ?6)`,
      id, project, caller.kind, caller.kind === "bot" ? caller.bot : null, epic, nowMilliseconds,
    );
    run("insert into card_epic (card, project, epic) values (?, ?, ?) on conflict (card) do update set epic = excluded.epic", id, project, epic);
  }

  function removeEpic(epic: number, caller: Caller, nowMilliseconds: number): void {
    run(
      `insert into card_epic_change (card, project, author, author_bot, previous, is_removal, after_change, step, created_ms)
      select card_epic.card, card_epic.project, ?2, ?3, epic.name, 1, ${placeOfEach.afterChange}, ${placeOfEach.step}, ?4
      from card_epic join epic on epic.id = card_epic.epic where card_epic.epic = ?1 order by card_epic.card`,
      epic, caller.kind, caller.kind === "bot" ? caller.bot : null, nowMilliseconds,
    );
    run("update card_epic set epic = null where epic = ?", epic);
    run("update epic set removed_ms = ?, version = version + 1 where id = ?", nowMilliseconds, epic);
  }

  function writeEpic(project: number, caller: Caller, decision: EpicWrite, nowMilliseconds: number): number {
    if (decision.kind === "createEpic") return Number(run("insert into epic (project, name, same_as, created_ms) values (?, ?, ?, ?)", project, decision.name, decision.sameAs, nowMilliseconds).lastInsertRowid);
    if (decision.kind === "renameEpic") run("update epic set name = ?, same_as = ?, version = version + 1 where id = ?", decision.name, decision.sameAs, decision.epic);
    if (decision.kind === "removeEpic") removeEpic(decision.epic, caller, nowMilliseconds);
    return decision.epic;
  }

  function addChange(id: number, project: number, caller: Author, { field, previous, value, reason }: CardWrite["changes"][number], nowMilliseconds: number): number {
    const bot = caller.kind === "bot" ? caller.bot : null;
    return Number(run("insert into card_change (card, project, author, author_bot, field, previous, value, reason, created_ms) values (?, ?, ?, ?, ?, ?, ?, ?, ?)", id, project, caller.kind, bot, field, previous, value, reason ?? null, nowMilliseconds).lastInsertRowid);
  }

  function write(id: number, project: number, caller: Author, { card: next, approval, isRemoved, order, changes, run: ended, isReturn, record, confirms }: CardWrite, nowMilliseconds: number): void {
    const last = changes.map((change) => addChange(id, project, caller, change, nowMilliseconds)).at(-1) ?? null;
    run(
      "update card set title = ?, details = ?, done_when = ?, place = ?, is_fixed = ?, priority = ?, kind = ?, bot = ?, version = version + 1, removed_ms = ? where id = ?",
      next.title, next.details, next.doneWhen, next.place, Number(next.isFixed), next.priority, next.kind, next.bot, isRemoved ? nowMilliseconds : null, id,
    );
    if (approval !== "kept") run("update card set approval = ? where id = ?", approval === "given" ? last : null, id);
    if (record && last !== null) records.save(last, id, record);
    if (confirms !== undefined && last !== null) records.confirm(confirms, last);
    if (isRemoved || (approval === "given" && caller.kind === "user")) userCalls.close("card", id, nowMilliseconds);
    if (ended) endRun(ended.run, ended.end, nowMilliseconds);
    const place = database.prepare("update card set position = ?1 where project = ?2 and number = ?3 and position <> ?1");
    order?.forEach((number, index) => place.run(index + 1, project, number));
    if (isReturn && next.place === "done") {
      run(
        `insert into done_return (change, done_change)
        select max(id), (select max(done.id) from card_change as done where done.card = ?1 and done.field = 'place' and done.value = 'done' and done.id < max(card_change.id) and not exists (select 1 from done_return where change = done.id))
        from card_change where card = ?1 and field = 'place'`,
        id,
      );
    }
    if (next.place === "done") letGo({ waited: id }, nowMilliseconds);
  }

  const rowOfRun = (id: number) => one(`select ${cardColumns} from ${cardTables} join card_run on card_run.card = card.id where card_run.id = ? and card.removed_ms is null`, id);

  const viewOf = (row: Row, caller: BoardCaller): CardView => ({ card: cardOf(row), caller, presenceOf: presenceIn(Number(row["project"])), column: columnOf(Number(row["project"])), run: openRunOf(database, Number(row["id"])), hasCheck: checkOf(database, Number(row["id"])) !== null });

  function letGoOne(waitingCard: number, id: number, text: string, nowMilliseconds: number): void {
    const row = rowOfRun(id);
    if (!row) return;
    const view = viewOf(row, { kind: "user" });
    const saved = one("select bot, started_by, start_change, continues from card_run where id = ?", id);
    const starter = numberOrNull(saved?.["started_by"]);
    const start = starter === null ? null : { view: botStartViewOf(row, starter, id), startChange: Number(saved?.["start_change"]) };
    const decision = rules.letGo({ card: view, bot: Number(saved?.["bot"]), goesOn: typeof saved?.["continues"] === "number", waitsFor: waitedCardsOf(waitingCard), start });
    if (decision.kind === "wait") return;
    if (decision.kind === "end") return endRun(id, decision.end, nowMilliseconds);
    run("update card_run set left_place = ?, left_position = ?, was_fixed = ?, version = version + 1 where id = ?", String(row["place"]), Number(row["position"]), Number(row["is_fixed"]), id);
    write(waitingCard, Number(row["project"]), { kind: "app" }, decision.write, nowMilliseconds);
    run("update run_wait set let_go_ms = ? where run = ?", nowMilliseconds, id);
    saveRunMessage(database, { run: id, part: "card", text }, nowMilliseconds);
  }

  // A card that can't start never undoes what let it go, so each one has its own savepoint.
  function letGo(of: Freed, nowMilliseconds: number): void {
    const [condition, changed] = "waited" in of ? ["exists (select 1 from card_wait where card_wait.card = card.id and card_wait.waits_for = ?)", of.waited] : ["card.id = ?", of.waiting];
    const waiting = all(
      `select card.id, card_run.id as run, run_wait.text from run_wait join card_run on card_run.id = run_wait.run join card on card.id = card_run.card
      where run_wait.let_go_ms is null and card_run.ended_ms is null and ${condition} order by case card.place when 'doing' then 1 when 'todo' then 2 when 'backlog' then 3 else 4 end, card.position, card.id`,
      changed,
    );
    waiting.forEach((row) => {
      const id = Number(row["run"]);
      database.exec("savepoint let_go");
      try {
        letGoOne(Number(row["id"]), id, String(row["text"]), nowMilliseconds);
      } catch {
        database.exec("rollback to let_go");
        endRun(id, rules.endNotStarted, nowMilliseconds);
      }
      database.exec("release let_go");
    });
  }

  const folderOf = (bot: SQLOutputValue | undefined) => textOrNull(one("select folder from bot where id = ?", numberOrNull(bot))?.["folder"]);

  // The result answers the open question, and makes a reminder that still waits useless.
  function startCheck(id: number, check: number, result: number, nowMilliseconds: number): void {
    endQuestion(database, id);
    cancelReminders(database, id, nowMilliseconds);
    saveCheckRun(database, { run: id, check, result, isByUser: false }, nowMilliseconds);
  }

  const historyOf = (row: Row): readonly CardChange[] => all(joinedHistory, Number(row["id"])).map(changeOf);

  function startViewOf(row: Row): StartView {
    const names = new Map(all("select id, name from bot where project = ?", Number(row["project"])).map((bot) => [Number(bot["id"]), String(bot["name"])]));
    const cardPrefix = String(one("select card_prefix from project where id = ?", Number(row["project"]))?.["card_prefix"]);
    return { ...viewOf(row, { kind: "user" }), history: historyOf(row), nameOf: (bot) => names.get(bot) ?? "", cardPrefix, nextRun: nextRun(database), check: checkOf(database, Number(row["id"])), botFolder: folderOf(row["bot"]), lastCheck: lastCheckOf(database, Number(row["id"])), waitsFor: waitedCardsOf(Number(row["id"])), endedRuns: endedRunsOf(database, Number(row["id"])) };
  }

  const startsOf = (starter: number, except = 0): SavedStarts => ({
    openStarts: Number(one("select count(*) as count from card_run where started_by = ? and id <> ? and ended_ms is null", starter, except)?.["count"]),
  });

  const botStartViewOf = (row: Row, starter: number, except = 0): BotStartView => ({
    ...startViewOf(row),
    starter,
    mayStart: isAllowed(starter, startCards),
    ...startsOf(starter, except),
  });

  function saveStart(row: Row, { bot, check, text, waits }: RunStart, { request, startedBy }: Pick<NewRun, "request" | "startedBy">, nowMilliseconds: number): number {
    return saveRun(database, Number(row["id"]), { request, startedBy, bot, check, text, waits, left: { place: String(row["place"]), position: Number(row["position"]), isFixed: row["is_fixed"] === 1 } }, nowMilliseconds);
  }

  // The new run waits as one that was started with a card missing, and keeps who started the one before.
  function goOnAfter(row: Row, { run: ended, bot }: SavedResult, number: number, decide: Parameters<ResultStore["settleResult"]>[3], nowMilliseconds: number): void {
    const [cardId, project] = [Number(row["id"]), Number(row["project"])];
    const startedBy = numberOrNull(one("select started_by from card_run where id = ?", ended)?.["started_by"]);
    const decision = decide({ start: startViewOf(row), asBot: startedBy === null ? null : botStartViewOf(row, startedBy), bot, wait: namedWait(database, cardId, { project, number }) });
    if (!decision) return;
    const goesOn = decision.kind === "goOn";
    const waitsFor = cardIdOf(database, { project, number });
    if (goesOn && decision.adds && waitsFor !== null) saveWaitChange(database, { card: cardId, project, waitsFor, isRemoval: false, byBot: bot }, nowMilliseconds);
    const id = saveRun(database, cardId, { request: randomUUID(), startedBy, bot, check: goesOn ? decision.check : null, text: goesOn ? decision.text : "", waits: true, continues: ended, left: { place: String(row["place"]), position: Number(row["position"]), isFixed: false } }, nowMilliseconds);
    if (goesOn) return letGo({ waiting: cardId }, nowMilliseconds);
    // One message about both runs, with the reason, is enough for who started the card.
    run("update card_run set starter_told_ms = ? where id = ?", nowMilliseconds, ended);
    endRun(id, decision.end, nowMilliseconds);
  }

  // The card goes back to where it was before the run.
  function giveUpRun(row: Row, saved: SavedRun, place: Card["place"], author: Author, end: RunEnd, nowMilliseconds: number): void {
    const id = Number(row["id"]);
    const project = Number(row["project"]);
    const next = one("select number from card where project = ? and place = ? and position >= ? and id <> ? and removed_ms is null order by position, id limit 1", project, place, saved.leftPosition, id);
    const view = viewOf(row, { kind: "user" });
    endRun(saved.id, end, nowMilliseconds);
    const decision = rules.goBack({ ...view, left: { place, before: numberOrNull(next?.["number"]), wasFixed: saved.wasFixed } });
    if (decision) write(id, project, author, decision, nowMilliseconds);
    if (!decision) letGo({ waited: id }, nowMilliseconds);
  }

  const startsWithoutPermission = () => all("select id from card_run where started_by is not null and ended_ms is null and not exists (select 1 from permission where bot = card_run.started_by and name = ?) order by left_position, id desc", startCards);

  // What may already be in a terminal goes on. The first of the column goes back first, so each card finds the place that it left.
  function giveUpStarts(nowMilliseconds: number): boolean {
    const waiting = startsWithoutPermission().flatMap(({ id }) => {
      const row = rowOfRun(Number(id));
      const saved = savedRun(database, "id", Number(id));
      const place = oneOf(places, saved?.leftPlace ?? undefined);
      return row && saved && place && openRunOf(database, saved.card)?.canCancel ? [{ row, saved, place }] : [];
    });
    waiting.forEach(({ row, saved, place }) => giveUpRun(row, saved, place, { kind: "app" }, runStartTakenBack, nowMilliseconds));
    return waiting.length > 0;
  }

  function takeStartsBack(bot: number, nowMilliseconds: number): void {
    run("delete from permission where bot = ? and name = ?", bot, startCards);
    giveUpStarts(nowMilliseconds);
  }

  return {
    ...checkRows(database),
    letGo,
    takeStartsBack,
    giveUpLostStarts: (nowMilliseconds) => startsWithoutPermission().length > 0 && inTransaction(database, () => giveUpStarts(nowMilliseconds)),

    placeOf: (session) => {
      const row = one("select bot.id, bot.project, project.card_prefix from session join bot on bot.id = session.bot join project on project.id = bot.project where session.id = ? and session.ended_ms is null and bot.removed_ms is null", session);
      if (!row) return null;
      const project = Number(row["project"]);
      const bots = all("select id, name, removed_ms, archived_ms from bot where project = ? order by id", project).map((bot) => ({ id: Number(bot["id"]), name: String(bot["name"]), isRemoved: bot["removed_ms"] !== null, isArchived: bot["archived_ms"] !== null }));
      return { bot: Number(row["id"]), project, cardPrefix: String(row["card_prefix"]), bots };
    },

    card,

    cards: (project, filter) => {
      const { numbers, bot, isApproved, epic } = filter;
      return all(
        `select ${lineColumns}, given.author, given.author_bot, exists (select 1 from user_approval where change = card.approval) as is_recorded, exists (select 1 from card_change where ${changedSince}) as has_changed
        from ${cardTables} left join card_change as given on given.id = card.approval
        where card.project = ?1 and card.removed_ms is null and card.place in (select value from json_each(?2)) and (?7 is null or card.number in (select value from json_each(?7))) and (?3 is null or card.bot = ?3) and (?4 is null or (card.approval is not null) = ?4) and (?5 = 0 or card_epic.epic is ?6)
        order by case card.place when 'backlog' then 1 when 'todo' then 2 when 'doing' then 3 else 4 end, card.position, card.id`,
        project, JSON.stringify(placesIn(filter)), bot ?? null, isApproved === undefined ? null : Number(isApproved), Number(epic !== undefined), epic ?? null, numbers ? JSON.stringify(numbers) : null,
      ).map((row) => ({ ...sharedOf(row), approval: row["approval"] === null ? null : { author: row["is_recorded"] === 1 ? { kind: "user" } : authorOf(row["author"], row["author_bot"]), hasChangedSince: row["has_changed"] === 1 } }));
    },

    history: (key) => {
      const row = rowOf(key);
      return row ? historyOf(row) : [];
    },

    check: (key) => {
      const row = rowOf(key);
      return row ? checkOf(database, Number(row["id"])) : null;
    },

    epics: epicsOf,

    changeEpic: (project, given, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!one("select 1 from project where id = ?", project)) return { kind: "projectNotFound" };
        const caller = callerIn(project, given);
        if (!caller) return { kind: "callerNotFound" };
        const decision = decide({ caller, epics: epicsOf(project) });
        if (!isEpicWrite(decision)) return decision;
        const epic = writeEpic(project, given, decision, nowMilliseconds);
        return { kind: "epicChanged", epic: epicsOf(project).find(({ id }) => id === epic) ?? null };
      }),

    putInEpic: (key, given, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const caller = callerIn(key.project, given);
        if (!caller) return { kind: "callerNotFound" };
        const row = rowOf(key);
        if (!row) return { kind: "cardNotFound" };
        const decision = decide({ caller, epics: epicsOf(key.project), card: cardOf(row) });
        if (!isCardEpicWrite(decision)) return decision;
        putInEpic(Number(row["id"]), key.project, given, decision.epic, nowMilliseconds);
        return { kind: "changed", card: card(key) };
      }),

    create: (project, given, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!one("select 1 from project where id = ?", project)) return { kind: "projectNotFound" };
        const caller = callerIn(project, given);
        if (!caller) return { kind: "callerNotFound" };
        const decision = decide({ caller, presenceOf: presenceIn(project), epics: epicsOf(project) });
        if (!isCreation(decision)) return decision;
        const { title, details, doneWhen, priority, kind, bot, createdBy, ideaOf } = decision.card;
        const number = Number(one("update project set last_card = last_card + 1 where id = ? returning last_card", project)?.["last_card"]);
        const { lastInsertRowid } = run(
          "insert into card (project, number, title, details, done_when, priority, kind, bot, created_by, idea_of, position) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, (select coalesce(max(position), 0) + 1 from card where project = ?1 and place = 'backlog'))",
          project, number, title, details, doneWhen, priority, kind, bot, createdBy, ideaOf,
        );
        addChange(Number(lastInsertRowid), project, given, { field: "created", previous: null, value: null }, nowMilliseconds);
        if (decision.epic !== null) putInEpic(Number(lastInsertRowid), project, given, decision.epic, nowMilliseconds);
        return { kind: "created", card: required(card({ project, number }), "card") };
      }),

    change: (key, given, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const caller = callerIn(key.project, given);
        if (!caller) return { kind: "callerNotFound" };
        const row = rowOf(key);
        if (!row) return { kind: "cardNotFound" };
        const decision = decide(viewOf(row, caller));
        if (!isWrite(decision)) return decision;
        write(Number(row["id"]), key.project, given, decision, nowMilliseconds);
        return { kind: "changed", card: card(key) };
      }),

    recordApproval: (key, bot, message, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const caller = callerIn(key.project, { kind: "bot", bot });
        if (!caller) return { kind: "callerNotFound" };
        const row = rowOf(key);
        if (!row) return { kind: "cardNotFound" };
        const id = Number(row["id"]);
        const found = records.messageFor(bot, key.project, message);
        const cardPrefix = String(one("select card_prefix from project where id = ?", key.project)?.["card_prefix"]);
        const decision = decide({ ...viewOf(row, caller), mayRecord: isAllowed(bot, recordApprovals), cardPrefix, message: found, changedAtMilliseconds: records.changedAt(id), otherCards: records.otherCards(found, id) });
        if (!isWrite(decision)) return decision;
        write(id, key.project, { kind: "bot", bot }, decision, nowMilliseconds);
        return { kind: "changed", card: card(key) };
      }),

    messagesOfUser: (session, name, limit) => {
      const bot = numberOrNull(one("select bot.id from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null and bot.removed_ms is null", session)?.["id"]);
      if (bot === null) return null;
      if (name === null) return records.messagesOfUser(bot, null, limit);
      const room = one("select room.id from member join room on room.id = member.room where member.bot = ? and room.name = ? and room.parent is null and room.removed_ms is null", bot, normalName(name));
      return room ? records.messagesOfUser(bot, Number(room["id"]), limit) : "notMember";
    },

    comment: (key, given, text, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!callerIn(key.project, given)) return { kind: "callerNotFound" };
        const row = rowOf(key);
        if (!row) return { kind: "cardNotFound" };
        const change = addChange(Number(row["id"]), key.project, given, { field: "comment", previous: null, value: text }, nowMilliseconds);
        if (given.kind === "user") userCalls.close("card", Number(row["id"]), nowMilliseconds);
        if (given.kind === "bot") userCalls.save(given.bot, text, { cardChange: change }, nowMilliseconds);
        return { kind: "commented" };
      }),

    conflictsOf: conflictsOfCard(database),

    tellPullRequest: (key, bot, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!callerIn(key.project, { kind: "bot", bot })) return { kind: "callerNotFound" };
        const row = rowOf(key);
        if (!row) return { kind: "cardNotFound" };
        const decision = decide(historyOf(row));
        if (!("action" in decision)) return decision;
        run(
          `insert into pull_request_action (card, bot, link, action, reviewer, reason, after_change, step, created_ms) values (?1, ?2, ?3, ?4, ?5, ?6, ${placeOfOne.afterChange}, ${placeOfOne.step}, ?7)`,
          Number(row["id"]), decision.bot, decision.link, decision.action, decision.reviewer, decision.reason, nowMilliseconds,
        );
        return { kind: "told" };
      }),

    previewStart: (key, decide) => {
      const row = rowOf(key);
      return row ? decide(startViewOf(row)) : { kind: "cardNotFound" };
    },

    startRun: (key, request, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const row = rowOf(key);
        if (!row) return { kind: "cardNotFound" };
        const id = Number(row["id"]);
        const earlier = savedRun(database, "request", request);
        if (earlier) return earlier.card === id ? { kind: "started", run: earlier.id, bot: earlier.bot, card: card(key) } : { kind: "requestReused" };
        const decision = decide(startViewOf(row));
        if (!isStart(decision)) return decision;
        write(id, key.project, { kind: "user" }, decision.write, nowMilliseconds);
        userCalls.close("card", id, nowMilliseconds);
        return { kind: "started", run: saveStart(row, decision, { request, startedBy: null }, nowMilliseconds), bot: decision.bot, card: card(key) };
      }),

    startRunAsBot: (key, starter, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!callerIn(key.project, { kind: "bot", bot: starter })) return { kind: "callerNotFound" };
        const row = rowOf(key);
        if (!row) return { kind: "cardNotFound" };
        const decision = decide(botStartViewOf(row, starter));
        if (!isStart(decision)) return decision;
        write(Number(row["id"]), key.project, { kind: "bot", bot: starter }, decision.write, nowMilliseconds);
        return { kind: "started", run: saveStart(row, decision, { request: randomUUID(), startedBy: starter }, nowMilliseconds), bot: decision.bot, waits: decision.waits, card: card(key) };
      }),

    cancelRun: (key, id, nowMilliseconds) =>
      inTransaction(database, () => {
        const row = rowOf(key);
        if (!row) return { kind: "cardNotFound" };
        const saved = savedRun(database, "id", id);
        if (!saved || saved.card !== row["id"]) return { kind: "runNotFound" };
        if (saved.isCancelledByUser) return { kind: "cancelled", card: card(key) };
        const view = viewOf(row, { kind: "user" });
        const place = oneOf(places, saved.leftPlace);
        if (view.run?.id !== id || !view.run.canCancel || !place) return { kind: "runNotWaiting" };
        giveUpRun(row, saved, place, { kind: "user" }, runCancelledByUser, nowMilliseconds);
        return { kind: "cancelled", card: card(key) };
      }),

    giveResult: (result, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const view = resultViewOf(database, result.session, result.run);
        if (!view) return { kind: "sessionEnded" };
        const { waitsFor } = result;
        const own = waitsFor === null ? undefined : one("select card, project from card_run where id = ?", result.run);
        const waited = own && waitsFor !== null ? { project: Number(own["project"]), number: waitsFor } : null;
        const decision = decide({ ...view, wait: own && waited ? namedWait(database, Number(own["card"]), waited) : null });
        if (!isResultToSave(decision)) return decision;
        saveResult(database, waited && cardIdOf(database, waited), { ...result, text: decision.text }, view.openDelivery, nowMilliseconds);
        return { kind: "saved" };
      }),

    closeAnswered: ({ session, run: id }, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const view = questionViewOf(database, session, id);
        if (!view) return { kind: "sessionEnded" };
        const open = view.run && !view.run.hasEnded ? openRunOf(database, Number(one("select card from card_run where id = ?", id)?.["card"])) : null;
        const asked = open?.check === null ? "question" : "check";
        const decision = decide({ ...view, asks: open?.needsUser ? asked : null });
        if (!isAnsweredToClose(decision)) return decision;
        saveAnswered(database, id, decision.turn, nowMilliseconds);
        return { kind: "closed" };
      }),

    waitingResults: () => waitingResults(database),
    marksAfterResult: (result, marks) => marksAfterResult(database, result, marks),

    settleResult: (id, ending, decide, goOn, nowMilliseconds) =>
      inTransaction(database, () => {
        const result = openResult(database, id);
        if (!result) return;
        const settled = endingOf(result, ending);
        saveEnding(database, id, settled, nowMilliseconds);
        if (settled.kind !== "counted") return;
        const row = rowOfRun(result.run);
        const { end, write: move, check } = decide(result, row ? viewOf(row, { kind: "user" }) : null);
        if (end) endRun(result.run, end, nowMilliseconds, false);
        if (row && end?.state === "waiting" && result.waitsFor !== null) goOnAfter(row, result, result.waitsFor, goOn, nowMilliseconds);
        if (end) tellStarters(nowMilliseconds);
        if (row && move) write(Number(row["id"]), Number(row["project"]), { kind: "app" }, move, nowMilliseconds);
        if (check !== undefined) startCheck(result.run, check, id, nowMilliseconds);
        if (end || check !== undefined) return;
        askUser(result.run, id, nowMilliseconds);
        if (settled.answer) userCalls.closeAnswer(result.bot, settled.answer, result.givenAtMilliseconds, nowMilliseconds);
      }),

    silentRuns: () => silentRuns(database),
    silentQuestions: () => silentQuestions(database),
    takeBackQuestion: (question, nowMilliseconds) => inTransaction(database, () => takeBackQuestion(database, question, nowMilliseconds)),

    endSilence: ({ run: id, delivery }, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const silent = silentRuns(database).find((other) => other.run === id && other.delivery === delivery);
        if (!silent) return;
        const row = rowOfRun(id);
        const effect = decide(silent, row ? viewOf(row, { kind: "user" }) : null);
        if (effect.kind === "end") endRun(id, effect.end, nowMilliseconds);
        if (effect.kind === "ask") askUser(id, null, nowMilliseconds, effect.lastWords);
        if (effect.kind === "remind") saveRunMessage(database, { run: id, part: "reminder", text: effect.text }, nowMilliseconds);
      }),

    answerRun: (key, id, request, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const row = rowOf(key);
        if (!row) return { kind: "cardNotFound" };
        const saved = savedRun(database, "id", id);
        if (!saved || saved.card !== row["id"]) return { kind: "runNotFound" };
        const earlier = one("select run from message where request = ?", request);
        if (earlier) return earlier["run"] === id ? { kind: "answered", card: card(key) } : { kind: "requestReused" };
        const open = openRunOf(database, saved.card);
        const cardPrefix = String(one("select card_prefix from project where id = ?", key.project)?.["card_prefix"]);
        const decision = decide({ run: { id, bot: saved.bot, allowsWorktree: one(`select 1 from card_run where id = ? and ${worktreeBase} is not null`, id) !== undefined, needsUser: open?.id === id && open.needsUser && open.check === null }, question: questionOf(database, id), hasNewResult: hasWaitingResult(database, id), key: `${cardPrefix}-${key.number}`, presenceOf: presenceIn(key.project) });
        if (!isAnswerToSend(decision)) return decision;
        endQuestion(database, id);
        saveRunMessage(database, { run: id, part: "answer", text: decision.text, request }, nowMilliseconds);
        return { kind: "answered", card: card(key) };
      }),

    beginCheck: (id, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const row = one("select check_run.saved_check, check_run.run, check_run.card, card_run.bot, card_result.worktree, card_result.worktree_identity from check_run join card_run on card_run.id = check_run.run join card_result on card_result.id = check_run.result where check_run.id = ? and check_run.state = 'waiting'", id);
        if (!row) return null;
        const check = required(checkOf(database, Number(row["saved_check"]), "id"), "check_run");
        const worktree = worktreeOf(row);
        const reason = decide({ check, hasCheck: checkOf(database, Number(row["card"])) !== null, botFolder: String(folderOf(row["bot"])), worktree });
        if (!reason) {
          run("update check_run set state = 'running', started_ms = ?, version = version + 1 where id = ?", nowMilliseconds, id);
          return { command: check.command, folder: worktree?.folder ?? check.folder, folderIdentity: worktree?.identity ?? check.folderIdentity };
        }
        saveEnd(database, id, { state: "did not run", ending: reason }, { output: "", wasReturned: false, by: "app" }, nowMilliseconds);
        askUser(Number(row["run"]), null, nowMilliseconds);
        return null;
      }),

    saveProcess: (id, { number, startedAt }) => {
      const { changes } = run("update check_run set process_number = ?, process_start = ?, version = version + 1 where id = ? and state = 'running'", number, startedAt, id);
      if (changes !== 1) throw new Error("This Check was stopped before its command began");
    },

    endCheck: (id, { output, left }, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const ended = runningCheck(database, id);
        const row = ended && rowOfRun(ended.run);
        if (ended && row) {
          const { how, next } = decide({ ...ended, card: viewOf(row, { kind: "user" }) });
          saveEnd(database, id, how, { output, wasReturned: next.kind === "return", by: "app" }, nowMilliseconds);
          if (next.kind === "return") saveRunMessage(database, { run: ended.run, part: "check", text: next.text }, nowMilliseconds);
          if (next.kind === "ask") askUser(ended.run, null, nowMilliseconds);
          if (next.kind === "end") endRun(ended.run, next.end, nowMilliseconds);
          if (next.kind === "end" && next.write) write(Number(row["id"]), Number(row["project"]), { kind: "app" }, next.write, nowMilliseconds);
        }
        run("update check_run set left_open = ?1, is_process_gone = ?1 is 0, version = version + 1 where id = ?2", left, id);
      }),

    stopCheck: (key, id, nowMilliseconds) =>
      inTransaction(database, () => {
        const row = rowOf(key);
        if (!row) return "cardNotFound";
        const open = one("select id from check_run where run = ? and card = ? and ended_ms is null", id, Number(row["id"]));
        if (!open) return "notRunning";
        saveEnd(database, Number(open["id"]), { state: "stopped" }, { output: "", wasReturned: false, by: "user" }, nowMilliseconds);
        askUser(id, null, nowMilliseconds);
        return "stopped";
      }),

    runCheckAgain: (key, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const row = rowOf(key);
        if (!row) return { kind: "cardNotFound" };
        const view = viewOf(row, { kind: "user" });
        const last = one("select check_run.run, check_run.result, card_result.worktree is not null as is_worktree from check_run join card_result on card_result.id = check_run.result where check_run.card = ? order by check_run.id desc limit 1", Number(row["id"]));
        const decision = decide({ card: view.card, run: view.run, check: checkOf(database, Number(row["id"])), botFolder: folderOf(row["bot"]), isInWorktree: last?.["is_worktree"] === 1 });
        if (!isRunAgain(decision)) return decision;
        endQuestion(database, Number(last?.["run"]));
        saveCheckRun(database, { run: Number(last?.["run"]), check: decision.check, result: Number(last?.["result"]), isByUser: true }, nowMilliseconds);
        return { kind: "asked", card: card(key) };
      }),

    managers: (project) => all("select bot.id from permission join bot on bot.id = permission.bot where bot.project = ? and bot.removed_ms is null and permission.name = ? order by bot.id", project, manageBoard).map(({ id }) => Number(id)),

    permissions: (bot) => {
      if (!one("select 1 from bot where id = ? and removed_ms is null", bot)) return null;
      const waiting = all("select card from card_run where started_by = ? and ended_ms is null", bot).filter(({ card: started }) => openRunOf(database, Number(started))?.canCancel).length;
      return { isManager: isAllowed(bot, manageBoard), isStarter: isAllowed(bot, startCards), isOperator: isAllowed(bot, startAndStopBots), isOrganizer: isAllowed(bot, organizeTheTeam), isModelChanger: isAllowed(bot, changeModels), isRecorder: isAllowed(bot, recordApprovals), lastOrder: lastOrderOf(bot), ...startsOf(bot), waiting };
    },

    setOperator: (bot, isOperator, nowMilliseconds) => setPermission(bot, startAndStopBots, isOperator, nowMilliseconds),
    setOrganizer: (bot, isOrganizer, nowMilliseconds) => setPermission(bot, organizeTheTeam, isOrganizer, nowMilliseconds),
    setModelChanger: (bot, isModelChanger, nowMilliseconds) => setPermission(bot, changeModels, isModelChanger, nowMilliseconds),

    setRecorder: (bot, isRecorder, nowMilliseconds) => setPermission(bot, recordApprovals, isRecorder, nowMilliseconds),

    setStarter: (bot, isStarter, nowMilliseconds) =>
      inTransaction(database, () => {
        const saved = one("select removing_ms from bot where id = ? and removed_ms is null", bot);
        if (!saved) return { kind: "notFound" };
        if (isStarter && saved["removing_ms"] !== null) return { kind: "botBeingRemoved" };
        if (isStarter) run("insert into permission (bot, name, given_ms) values (?, ?, ?) on conflict do nothing", bot, startCards, nowMilliseconds);
        if (isStarter || !isAllowed(bot, startCards)) return { kind: "changed", cancelled: 0, goesOn: 0 };
        const { openStarts } = startsOf(bot);
        takeStartsBack(bot, nowMilliseconds);
        const goesOn = startsOf(bot).openStarts;
        return { kind: "changed", cancelled: openStarts - goesOn, goesOn };
      }),

    setManager: (bot, isManager, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!one("select 1 from bot where id = ? and removed_ms is null", bot)) return "notFound";
        if (isManager) run("insert into permission (bot, name, given_ms) values (?, ?, ?) on conflict do nothing", bot, manageBoard, nowMilliseconds);
        if (!isManager) run("delete from permission where bot = ? and name = ?", bot, manageBoard);
        return "changed";
      }),
  };
}

export function leaveCards(database: DatabaseSync, bot: number, nowMilliseconds: number): void {
  database.prepare("insert into card_change (card, project, author, field, previous, reason, created_ms) select id, project, 'app', 'bot', bot, 'bot removed', ? from card where bot = ? and removed_ms is null order by id").run(nowMilliseconds, bot);
  database.prepare("update card set bot = null, version = version + 1 where bot = ? and removed_ms is null").run(bot);
}
