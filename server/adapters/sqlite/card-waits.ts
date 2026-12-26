import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { type CardKey, places } from "../../core/ports/board.ts";
import type { LastDone, NamedWait, WaitedCard, WaitStore } from "../../core/ports/card-waits.ts";
import { runReasons } from "../../core/ports/runs.ts";
import { placeInHistory } from "./history.ts";
import { inTransaction } from "./rows.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

const { afterChange, step } = placeInHistory("?1");
const doneColumns = "last.id as done_change, last.author_bot, exists (select 1 from done_confirmation where done_change = last.id) as is_confirmed";
const lastMove = `left join card_change as moved on moved.id = (select max(id) from card_change where card_change.card = card.id and field = 'place')
  left join done_return on done_return.change = moved.id
  left join card_change as last on last.id = coalesce(done_return.done_change, moved.id) and last.value = 'done'`;
// The user started it again, and neither ended that wait nor moved the card after it.
const isStartedAgain = `exists (
  select 1 from card_run join run_wait on run_wait.run = card_run.id
  where card_run.id = (select max(id) from card_run where card_run.card = card.id) and run_wait.let_go_ms is null
    and card_run.state in ('open', 'interrupted') and card_run.ended_by is not 'user' and run_wait.last_change >= moved.id)`;
// A cancelled start is told to the bot that made it. When there is no such bot, only the user can know it.
const isCancelledUntold = `(card_run.state = 'cancelled' and card_run.starter_told_ms is null and card_run.reason <> '${runReasons.restored}')`;
// A card that was removed can't start, so it closes no circle.
const makesCircle = `exists (
  with recursive ahead (id) as (select ?2 union select card_wait.waits_for from ahead join card_wait on card_wait.card = ahead.id join card on card.id = card_wait.waits_for where card.removed_ms is null)
  select 1 from ahead where id = ?1)`;

const placeOf = (row: Row) => places.find((place) => place === row["place"]) ?? "backlog";

const lastDoneOf = (row: Row): LastDone | null =>
  typeof row["done_change"] === "number" ? { change: row["done_change"], byBot: typeof row["author_bot"] === "number" ? row["author_bot"] : null, isConfirmed: row["is_confirmed"] === 1 } : null;

const waitedCardOf = (row: Row): WaitedCard => ({ number: Number(row["number"]), title: String(row["title"]), version: Number(row["version"]), isRemoved: row["removed_ms"] !== null, place: placeOf(row), isStartedAgain: row["is_started_again"] === 1, lastDone: lastDoneOf(row) });

export function waitedCardReader(database: DatabaseSync): (card: number) => readonly WaitedCard[] {
  const query = database.prepare(`select card.number, card.title, card.version, card.place, card.removed_ms, ${isStartedAgain} as is_started_again, ${doneColumns} from card_wait join card on card.id = card_wait.waits_for ${lastMove} where card_wait.card = ? order by card_wait.id`);
  return (card) => query.all(card).map(waitedCardOf);
}

const numberedCard = (database: DatabaseSync, { project, number }: CardKey) => database.prepare(`select card.*, ${isStartedAgain} as is_started_again, ${doneColumns} from card ${lastMove} where card.project = ? and card.number = ?`).get(project, number);

export const cardIdOf = (database: DatabaseSync, key: CardKey): number | null => {
  const row = numberedCard(database, key);
  return row ? Number(row["id"]) : null;
};

export function namedWait(database: DatabaseSync, card: number, key: CardKey): NamedWait {
  const waited = numberedCard(database, key);
  const waitedId = waited ? Number(waited["id"]) : null;
  const list = database.prepare("select waits_for from card_wait where card = ?").all(card);
  return {
    number: key.number,
    waited: waited ? waitedCardOf(waited) : null,
    isSameCard: waitedId === card,
    isOnBoard: waited?.["removed_ms"] === null,
    isInList: list.some((row) => row["waits_for"] === waitedId),
    count: list.length,
    makesCircle: database.prepare(`select ${makesCircle} as circle`).get(card, waitedId)?.["circle"] === 1,
  };
}

export type NewWait = { readonly card: number; readonly project: number; readonly waitsFor: number; readonly isRemoval: boolean; readonly byBot: number | null };

export function saveWaitChange(database: DatabaseSync, { card, project, waitsFor, isRemoval, byBot }: NewWait, nowMilliseconds: number): void {
  database
    .prepare(`insert into card_wait_change (card, project, waits_for, is_removal, author_bot, after_change, step, created_ms) values (?1, ?2, ?3, ?4, ?5, ${afterChange}, ${step}, ?6)`)
    .run(card, project, waitsFor, Number(isRemoval), byBot, nowMilliseconds);
  database.prepare("update card set version = version + 1 where id = ?").run(card);
}

// `letGo` starts the cards that waited only for what changed, in the same transaction.
export function createWaitStore(database: DatabaseSync, letGo: (of: { readonly waited: number } | { readonly waiting: number }, nowMilliseconds: number) => void): WaitStore {
  const waitedCardsOf = waitedCardReader(database);
  const cardIn = ({ project, number }: CardKey) => database.prepare(`select card.id, card.version, card.place, card.removed_ms, ${doneColumns} from card ${lastMove} where card.project = ? and card.number = ?`).get(project, number);

  return {
    waitsFor: (key) => {
      const card = cardIn(key);
      return card && card["removed_ms"] === null ? waitedCardsOf(Number(card["id"])) : [];
    },

    waiting: (project) =>
      database
        .prepare("select card.id, card.project, card.number, card.title, card_run.bot, run_wait.started_ms from run_wait join card_run on card_run.id = run_wait.run join card on card.id = card_run.card where run_wait.let_go_ms is null and card_run.ended_ms is null and (?1 is null or card.project = ?1) order by run_wait.run")
        .all(project)
        .map((row) => ({ project: Number(row["project"]), number: Number(row["number"]), title: String(row["title"]), bot: Number(row["bot"]), startedAtMilliseconds: Number(row["started_ms"]), waitsFor: waitedCardsOf(Number(row["id"])) })),

    endedWaits: () =>
      database
        .prepare(
          `select card.number, card.title, card_run.bot, card_run.reason, card_run.ended_ms, bot.name as bot_name, bot.project as bot_project from run_wait join card_run on card_run.id = run_wait.run join card on card.id = card_run.card join bot on bot.id = card_run.bot
          where run_wait.let_go_ms is null and (card_run.state = 'interrupted' or ${isCancelledUntold}) and card_run.ended_by = 'app' and card.removed_ms is null
            and not exists (select 1 from card_run as later where later.card = card.id and later.id > card_run.id)
            and not exists (select 1 from card_change where card_change.card = card.id and card_change.id > card_run.after_change and card_change.author = 'user') order by card_run.id`,
        )
        .all()
        .map((row) => ({ number: Number(row["number"]), title: String(row["title"]), bot: Number(row["bot"]), reason: String(row["reason"]), endedAtMilliseconds: Number(row["ended_ms"]), owner: { name: String(row["bot_name"]), project: Number(row["bot_project"]) } })),

    change: (key, other, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const card = cardIn(key);
        if (!card || card["removed_ms"] !== null) return "cardNotFound";
        const id = Number(card["id"]);
        const waitedId = cardIdOf(database, { ...key, number: other });
        const decision = decide({ version: Number(card["version"]), ...namedWait(database, id, { ...key, number: other }) });
        if (typeof decision === "string") return decision;
        if (waitedId === null) return "cardNotFound";
        saveWaitChange(database, { card: id, project: key.project, waitsFor: waitedId, isRemoval: decision.kind === "remove", byBot: null }, nowMilliseconds);
        if (decision.kind === "remove") letGo({ waiting: id }, nowMilliseconds);
        return "changed";
      }),

    confirmDone: (key, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const card = cardIn(key);
        if (!card || card["removed_ms"] !== null) return "cardNotFound";
        const decision = decide({ version: Number(card["version"]), place: placeOf(card), lastDone: lastDoneOf(card) });
        if (typeof decision === "string") return decision;
        database.prepare(`insert into done_confirmation (card, done_change, after_change, step, created_ms) values (?1, ?2, ${afterChange}, ${step}, ?3)`).run(Number(card["id"]), decision.change, nowMilliseconds);
        letGo({ waited: Number(card["id"]) }, nowMilliseconds);
        return "confirmed";
      }),
  };
}
