import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { CardConflictStore, CardInWork, ConflictsOfCard, SavedConflict, SeenPair } from "../../core/ports/card-conflicts.ts";
import { inTransaction } from "./rows.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

const inWork = `card_run.ended_ms is null and card.place = 'doing' and card.removed_ms is null and bot.removed_ms is null and bot.removing_ms is null
  and not exists (select 1 from run_wait where run_wait.run = card_run.id and let_go_ms is null)`;
const areStillInWork = `(select count(*) from card_run join card on card.id = card_run.card join bot on bot.id = card_run.bot where card_run.id in (one_run, other_run) and ${inWork}) = 2`;

const namesIn = (value: unknown): readonly string[] => JSON.parse(String(value)) as readonly string[];

const savedOf = (row: Row, { one, other }: SeenPair): SavedConflict => ({
  files: namesIn(row["files"]),
  toldFiles: namesIn(row["told_files"]),
  toldAtMilliseconds: Number(row["told_ms"]),
  isOfTheseRuns: row["one_run"] === one.run && row["other_run"] === other.run,
  isOpen: row["ended_ms"] === null,
});

export function createCardConflictStore(database: DatabaseSync): CardConflictStore {
  const all = (sql: string, ...values: readonly number[]) => database.prepare(sql).all(...values);
  const run = (sql: string, ...values: readonly (number | string)[]) => database.prepare(sql).run(...values);

  const cardsInWork = (): readonly CardInWork[] =>
    all(
      `select card.id, card.project, project.card_prefix, card.number, card_run.id as run, card_run.bot, bot.name, card_run.started_ms
      from card_run join card on card.id = card_run.card join project on project.id = card.project join bot on bot.id = card_run.bot where ${inWork} order by card.id`,
    ).map((row) => ({
      card: Number(row["id"]), project: Number(row["project"]), key: `${row["card_prefix"]}-${row["number"]}`, run: Number(row["run"]), bot: Number(row["bot"]), botName: String(row["name"]), startedAtMilliseconds: Number(row["started_ms"]),
    }));

  const rowOf = ({ one, other }: SeenPair) => database.prepare("select * from card_conflict where one_card = ? and other_card = ?").get(one.card, other.card);

  function tell(project: number, { bot, text }: { readonly bot: number; readonly text: string }, nowMilliseconds: number): number {
    const { lastInsertRowid } = run("insert into message (project, author, text, created_ms) values (?, 'app', ?, ?)", project, text, nowMilliseconds);
    run("insert into delivery (message, project, bot) values (?, ?, ?)", Number(lastInsertRowid), project, bot);
    return Number(lastInsertRowid);
  }

  const takeBack = (message: number, nowMilliseconds: number): boolean =>
    run("update delivery set state = 'cancelled', reason = 'the conflict changed or ended', ended_ms = ?, stuck_ms = null where message = ? and state = 'waiting'", nowMilliseconds, message).changes > 0;

  return {
    cardsInWork,

    hasOpen: () => all("select 1 from card_conflict where ended_ms is null limit 1").length > 0,

    save: (pairs, decide, nowMilliseconds) =>
      inTransaction(database, () => {
        const open = new Set(cardsInWork().map(({ run: id }) => id));
        const kept = new Set<string>();
        let isChanged = false;
        let isTold = false;
        for (const pair of pairs.filter(({ one, other }) => open.has(one.run) && open.has(other.run))) {
          const row = rowOf(pair);
          const saved = row ? savedOf(row, pair) : null;
          const decision = decide(pair, saved);
          if (decision || (pair.files === null && saved?.isOfTheseRuns)) kept.add(`${pair.one.card} ${pair.other.card}`);
          if (!decision) continue;
          const { files, toldFiles, message } = decision;
          const [filesText, toldText] = [JSON.stringify(files), JSON.stringify(toldFiles)];
          if (row && !message && saved?.isOpen && saved.isOfTheseRuns && row["files"] === filesText) continue;
          isChanged = true;
          if (row && message) takeBack(Number(row["message"]), nowMilliseconds);
          const sent = message ? tell(pair.one.project, message, nowMilliseconds) : Number(row?.["message"]);
          run(
            `insert into card_conflict (project, one_card, other_card, one_run, other_run, files, told_files, since_ms, told_ms, message) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?10)
            on conflict (one_card, other_card) do update set since_ms = iif(ended_ms is null and one_run = ?4 and other_run = ?5, since_ms, ?8), one_run = ?4, other_run = ?5, files = ?6, told_files = ?7, told_ms = iif(?9, ?8, told_ms), message = ?10, ended_ms = null, version = version + 1`,
            pair.one.project, pair.one.card, pair.other.card, pair.one.run, pair.other.run, filesText, toldText, nowMilliseconds, Number(message !== null), sent,
          );
          isTold ||= message !== null;
        }
        const gone = all("select id, one_card, other_card, message from card_conflict where ended_ms is null").filter(({ one_card, other_card }) => !kept.has(`${one_card} ${other_card}`));
        gone.forEach(({ id, message }) => {
          // The bot didn't read it, so the same conflict can be told again.
          if (takeBack(Number(message), nowMilliseconds)) run("update card_conflict set told_files = '[]', told_ms = 0 where id = ?", Number(id));
          run("update card_conflict set ended_ms = ?, version = version + 1 where id = ?", nowMilliseconds, Number(id));
        });
        return { isChanged: isChanged || gone.length > 0, isTold };
      }),
  };
}

// A run that ended takes its notice away at once, before the next look closes the row.
export const conflictsOfCard = (database: DatabaseSync): ConflictsOfCard => ({ project, number }) =>
  database
    .prepare(
      `select second.number, card_run.bot, files, since_ms from card as first join card_conflict on first.id in (one_card, other_card) join card as second on second.id = iif(first.id = one_card, other_card, one_card)
      join card_run on card_run.id = iif(first.id = one_card, other_run, one_run) where first.project = ? and first.number = ? and card_conflict.ended_ms is null and ${areStillInWork} order by second.number`,
    )
    .all(project, number)
    .map((row) => ({ card: Number(row["number"]), bot: Number(row["bot"]), files: namesIn(row["files"]), sinceMilliseconds: Number(row["since_ms"]) }));
