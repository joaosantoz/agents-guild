import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { type CardKey, places } from "../../core/ports/board.ts";
import type { LastDone, WaitStore } from "../../core/ports/card-waits.ts";
import { placeInHistory } from "./history.ts";
import { inTransaction } from "./rows.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

const { afterChange, step } = placeInHistory("?1");
const doneColumns = "last.id as done_change, last.author_bot, exists (select 1 from done_confirmation where done_change = last.id) as is_confirmed";
const lastMove = "left join card_change as last on last.id = (select max(id) from card_change where card_change.card = card.id and field = 'place') and last.value = 'done'";
// A card that was removed can't start, so it closes no circle.
const makesCircle = `exists (
  with recursive ahead (id) as (select ?2 union select card_wait.waits_for from ahead join card_wait on card_wait.card = ahead.id join card on card.id = card_wait.waits_for where card.removed_ms is null)
  select 1 from ahead where id = ?1)`;

const placeOf = (row: Row) => places.find((place) => place === row["place"]) ?? "backlog";

const lastDoneOf = (row: Row): LastDone | null =>
  typeof row["done_change"] === "number" ? { change: row["done_change"], byBot: typeof row["author_bot"] === "number" ? row["author_bot"] : null, isConfirmed: row["is_confirmed"] === 1 } : null;

export function createWaitStore(database: DatabaseSync): WaitStore {
  const cardIn = ({ project, number }: CardKey) => database.prepare(`select card.id, card.version, card.place, card.removed_ms, ${doneColumns} from card ${lastMove} where card.project = ? and card.number = ?`).get(project, number);

  return {
    waitsFor: ({ project, number }) =>
      database
        .prepare(
          `select card.number, card.title, card.version, card.place, card.removed_ms, ${doneColumns} from card as waiting join card_wait on card_wait.card = waiting.id join card on card.id = card_wait.waits_for ${lastMove}
          where waiting.project = ? and waiting.number = ? and waiting.removed_ms is null order by card_wait.id`,
        )
        .all(project, number)
        .map((row) => ({ number: Number(row["number"]), title: String(row["title"]), version: Number(row["version"]), isRemoved: row["removed_ms"] !== null, place: placeOf(row), lastDone: lastDoneOf(row) })),

    change: (key, other, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const card = cardIn(key);
        if (!card || card["removed_ms"] !== null) return "cardNotFound";
        const [id, waited] = [Number(card["id"]), cardIn({ ...key, number: other })];
        const waitedId = waited ? Number(waited["id"]) : null;
        const list = database.prepare("select waits_for from card_wait where card = ?").all(id);
        const decision = decide({
          version: Number(card["version"]),
          isSameCard: waitedId === id,
          isOnBoard: waited?.["removed_ms"] === null,
          isInList: list.some((row) => row["waits_for"] === waitedId),
          count: list.length,
          makesCircle: database.prepare(`select ${makesCircle} as circle`).get(id, waitedId)?.["circle"] === 1,
        });
        if (typeof decision === "string") return decision;
        database
          .prepare(`insert into card_wait_change (card, project, waits_for, is_removal, after_change, step, created_ms) values (?1, ?2, ?3, ?4, ${afterChange}, ${step}, ?5)`)
          .run(id, key.project, waitedId, Number(decision.kind === "remove"), nowMilliseconds);
        database.prepare("update card set version = version + 1 where id = ?").run(id);
        return "changed";
      }),

    confirmDone: (key, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const card = cardIn(key);
        if (!card || card["removed_ms"] !== null) return "cardNotFound";
        const decision = decide({ version: Number(card["version"]), place: placeOf(card), lastDone: lastDoneOf(card) });
        if (typeof decision === "string") return decision;
        database.prepare(`insert into done_confirmation (card, done_change, after_change, step, created_ms) values (?1, ?2, ${afterChange}, ${step}, ?3)`).run(Number(card["id"]), decision.change, nowMilliseconds);
        return "confirmed";
      }),
  };
}
