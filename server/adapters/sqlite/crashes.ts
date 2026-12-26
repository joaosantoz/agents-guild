import type { DatabaseSync } from "node:sqlite";
import type { Crash, CrashStore, CutTurn } from "../../core/ports/crashes.ts";
import { reasonTexts } from "../../core/ports/deliveries.ts";
import { checkOf } from "./card-checks.ts";
import { inTransaction } from "./rows.ts";

// The terminals of one crash are found one after the other.
const longestGap = 60_000;

// Called inside the transaction that ends the session.
export function saveInCrash(database: DatabaseSync, session: number, nowMilliseconds: number): void {
  const last = database.prepare("select id from crash where closed_ms is null and last_ms between ? and ? order by id desc limit 1").get(nowMilliseconds - longestGap, nowMilliseconds)?.["id"];
  const crash = last === undefined ? database.prepare("insert into crash (seen_ms, last_ms) values (?1, ?1)").run(nowMilliseconds).lastInsertRowid : Number(last);
  database.prepare("update crash set last_ms = ? where id = ?").run(nowMilliseconds, crash);
  database.prepare("update session set crash = ? where id = ?").run(crash, session);
}

// Left out: what the user stopped, sent again or closed, a room, a bot that is being removed, one that received something after it, and one that is in another conversation now.
const turnsOfCrash = `select delivery.id, delivery.bot, bot.is_on, delivery.project, message.run, card.number, card.id as card, card.version
  from delivery join session on session.id = delivery.session join bot on bot.id = delivery.bot join message on message.id = delivery.message
    left join card_run on card_run.id = message.run left join card on card.id = card_run.card
  where session.crash = ? and delivery.state = 'interrupted' and delivery.reason = ? and delivery.inbox_done_ms is null and delivery.repeated_as is null and delivery.room is null
    and bot.removing_ms is null and bot.removed_ms is null
    and not exists (select 1 from delivery as later join mark on mark.delivery = later.id where later.bot = delivery.bot and later.id <> delivery.id and mark.refused_ms is null and mark.sending_ms >= session.ended_ms)
    and not exists (select 1 from session as present where present.bot = delivery.bot and present.ended_ms is null and present.conversation is not session.conversation)
  order by delivery.id`;

export function createCrashStore(database: DatabaseSync): CrashStore {
  const turnsOf = (crash: number): readonly CutTurn[] =>
    database.prepare(turnsOfCrash).all(crash, reasonTexts.terminalEnded).map((row) => ({
      bot: Number(row["bot"]),
      delivery: Number(row["id"]),
      isOff: row["is_on"] === 0,
      run: row["run"] === null ? null : { id: Number(row["run"]), card: { project: Number(row["project"]), number: Number(row["number"]) }, version: Number(row["version"]), check: checkOf(database, Number(row["card"]))?.id ?? null },
    }));

  function sayGoOn({ delivery }: CutTurn, text: string, nowMilliseconds: number): number {
    const message = database.prepare("insert into message (project, author, text, created_ms) select project, 'user', ?, ? from delivery where id = ?").run(text, nowMilliseconds, delivery).lastInsertRowid;
    database.prepare("update delivery set repeated_as = ?, inbox_done_ms = ? where id = ?").run(message, nowMilliseconds, delivery);
    return Number(database.prepare("insert into delivery (message, project, bot) select ?, project, bot from delivery where id = ?").run(message, delivery).lastInsertRowid);
  }

  // A card that waits for others has no message yet.
  const messageOfRun = (run: number): number | null => {
    const id = database.prepare("select delivery.id from delivery join message on message.id = delivery.message where message.run = ? and delivery.state = 'waiting' order by delivery.id limit 1").get(run)?.["id"];
    return id === undefined ? null : Number(id);
  };

  // The bots of an earlier click may still wait for their moment, so these ones go after them.
  function firstTime(spaceMilliseconds: number, nowMilliseconds: number): number {
    const last = database.prepare("select max(next_ms) as last from delivery where continues is not null and state = 'waiting' and next_ms > ?").get(nowMilliseconds - spaceMilliseconds)?.["last"];
    return typeof last === "number" ? last + spaceMilliseconds : nowMilliseconds;
  }

  return {
    open: () =>
      database.prepare("select id, seen_ms from crash where closed_ms is null order by id").all().flatMap((row): readonly Crash[] => {
        const id = Number(row["id"]);
        const turns = turnsOf(id);
        return turns.length ? [{ id, sinceMilliseconds: Number(row["seen_ms"]), turns }] : [];
      }),

    goOn: (crash, cuts, text, spaceMilliseconds, started, nowMilliseconds) =>
      inTransaction(database, () => {
        const first = firstTime(spaceMilliseconds, nowMilliseconds);
        const direct = turnsOf(crash).filter(({ delivery, run, isOff }) => run === null && !isOff && cuts.includes(delivery)).map((turn) => ({ cut: turn.delivery, next: sayGoOn(turn, text, nowMilliseconds) }));
        const ofCards = [...started].map(([cut, run]) => ({ cut, next: messageOfRun(run) }));
        const goesOn = [...direct, ...ofCards].toSorted((one, other) => one.cut - other.cut);
        goesOn.forEach(({ cut, next }, index) => next !== null && database.prepare("update delivery set continues = ?, next_ms = ? where id = ?").run(cut, first + index * spaceMilliseconds, next));
        return goesOn.map(({ cut }) => cut);
      }),

    close: (crash, nowMilliseconds) => (database.prepare("update crash set closed_ms = coalesce(closed_ms, ?) where id = ?").run(nowMilliseconds, crash).changes ? "closed" : "notFound"),
  };
}
