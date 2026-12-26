import type { DatabaseSync } from "node:sqlite";
import type { Crash, CrashStore, CutMessage, CutTurn } from "../../core/ports/crashes.ts";
import { reasonTexts } from "../../core/ports/deliveries.ts";
import { checkOf } from "./card-checks.ts";
import { takeUpGoOn } from "./later-texts.ts";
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

// Left out: a message that entered the turn of another one, what the user stopped, sent again or closed, a room, a bot that is being removed or is in another conversation now, a card with a newer run, and a bot to which the user wrote after the cut.
// A new run of the card closes the turn of the one before. A copy that the app made of an older message isn't new, and neither is a card or a message that already waited.
const turnsOfCrash = `select delivery.id, delivery.bot, bot.is_on, delivery.project, card_run.id as run, card.number, card.id as card, card.version, card.title
  from delivery join session on session.id = delivery.session join crash on crash.id = session.crash and crash.closed_ms is null join bot on bot.id = delivery.bot join message on message.id = delivery.message
    left join card_run on card_run.id = coalesce(message.run, (select max(id) from card_run where answered_in = delivery.id)) left join card on card.id = card_run.card
  where session.crash = ? and delivery.state = 'interrupted' and delivery.reason = ? and delivery.inbox_done_ms is null and delivery.repeated_as is null and delivery.room is null
    and bot.removing_ms is null and bot.archived_ms is null and bot.removed_ms is null and not exists (select 1 from early_try where early_try.delivery = delivery.id and early_try.outcome = 'entered')
    and not exists (select 1 from delivery as later join message as said on said.id = later.message where later.bot = delivery.bot and later.id > delivery.id and later.room is null and later.state <> 'cancelled'
      and said.author = 'user' and said.run is null and said.created_ms > session.ended_ms and later.continues is null and not exists (select 1 from delivery as older where older.repeated_as = said.id))
    and not exists (select 1 from session as present where present.bot = delivery.bot and present.ended_ms is null and present.conversation is not session.conversation)
  order by delivery.id`;

// A text to go on that was cut too stands for the message before it.
const firstCut = `with recursive cut (id) as (select ? union select delivery.continues from delivery join cut on delivery.id = cut.id where delivery.continues is not null)
  select message.author, bot.name, substr(message.text, 1, 1000) as text, message.created_ms from delivery join message on message.id = delivery.message left join bot on bot.id = message.author_bot where delivery.id = (select min(id) from cut)`;

export function createCrashStore(database: DatabaseSync): CrashStore {
  function cutMessageOf(delivery: number): CutMessage {
    const row = database.prepare(firstCut).get(delivery);
    const author = row?.["author"];
    return { author: author === "user" || author === "bot" ? author : "app", bot: typeof row?.["name"] === "string" ? row["name"] : null, text: String(row?.["text"]), writtenAtMilliseconds: Number(row?.["created_ms"]) };
  }

  const turnsOf = (crash: number): readonly CutTurn[] =>
    database.prepare(turnsOfCrash).all(crash, reasonTexts.terminalEnded).map((row) => ({
      bot: Number(row["bot"]),
      delivery: Number(row["id"]),
      isOff: row["is_on"] === 0,
      run: row["run"] === null ? null : { id: Number(row["run"]), card: { project: Number(row["project"]), number: Number(row["number"]) }, title: String(row["title"]), version: Number(row["version"]), check: checkOf(database, Number(row["card"]))?.id ?? null },
      message: cutMessageOf(Number(row["id"])),
    }));

  function sayGoOn({ delivery, message: cut }: CutTurn, textFor: (message: CutMessage) => string, nowMilliseconds: number): number {
    const text = textFor(cut);
    const message = database.prepare("insert into message (project, author, text, created_ms) select project, 'user', ?, ? from delivery where id = ?").run(text, nowMilliseconds, delivery).lastInsertRowid;
    database.prepare("update delivery set repeated_as = ?, inbox_done_ms = ? where id = ?").run(message, nowMilliseconds, delivery);
    const next = Number(database.prepare("insert into delivery (message, project, bot) select ?, project, bot from delivery where id = ?").run(message, delivery).lastInsertRowid);
    takeUpGoOn(database, delivery, next);
    return next;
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

    goOn: (crash, cuts, textFor, spaceMilliseconds, started, nowMilliseconds) =>
      inTransaction(database, () => {
        const first = firstTime(spaceMilliseconds, nowMilliseconds);
        const direct = turnsOf(crash).filter(({ delivery, run, isOff }) => run === null && !isOff && cuts.includes(delivery)).map((turn) => ({ cut: turn.delivery, next: sayGoOn(turn, textFor, nowMilliseconds) }));
        const ofCards = [...started].map(([cut, run]) => ({ cut, next: messageOfRun(run) }));
        const goesOn = [...direct, ...ofCards].toSorted((one, other) => one.cut - other.cut);
        goesOn.forEach(({ cut, next }, index) => next !== null && database.prepare("update delivery set continues = ?, next_ms = ?, reason = ? where id = ?").run(cut, first + index * spaceMilliseconds, reasonTexts.goesOnAfterCrash, next));
        // The text to go on covers the message that entered the turn too.
        goesOn.forEach(({ cut }) => database.prepare("update delivery set inbox_done_ms = ? where inbox_done_ms is null and id in (select delivery from early_try where joined = ? and outcome = 'entered')").run(nowMilliseconds, cut));
        return goesOn.map(({ cut }) => cut);
      }),

    close: (crash, nowMilliseconds) => (database.prepare("update crash set closed_ms = coalesce(closed_ms, ?) where id = ?").run(nowMilliseconds, crash).changes ? "closed" : "notFound"),
  };
}
