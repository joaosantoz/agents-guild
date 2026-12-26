import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { ArchiveRefusal, ArchiveStore, WaitingOfBot } from "../../core/ports/archives.ts";
import type { TeamRules } from "../../core/ports/rooms.ts";
import { runBotArchived } from "../../core/ports/runs.ts";
import { busyBecause } from "./bot-folders.ts";
import type { Deliveries } from "./deliveries.ts";
import { cancelRemindersOf } from "./own-reminders.ts";
import { inTransaction } from "./rows.ts";

// A turn in a room answers the calls that wait for it, or the ones that it carries after it began.
const callsIn = (author: string) => `exists (select 1 from mention join message as calling on calling.id = mention.message where mention.bot = delivery.bot and calling.author ${author}
  and case delivery.state when 'waiting' then mention.waits = 1 and calling.room = delivery.room else mention.waits = 0 and mention.carried_by = delivery.id end)`;
const open = "from delivery join message on message.id = delivery.message where delivery.bot = ?1 and delivery.ended_ms is null and delivery.state <> 'unconfirmed'";
const ofUser = `(case when delivery.room is null then message.author = 'user' and message.run is null else ${callsIn("= 'user'")} end)`;
// One in doubt isn't here, because the agent may have it. A turn that waits in a room is here for the calls of bots, also when the user called too.
const others = `${open} and case when delivery.room is not null and delivery.state = 'waiting' then ${callsIn("<> 'user'")} or not ${ofUser} else not ${ofUser} end`;

type Call = { readonly author: number; readonly project: number; readonly message: number };

export function createArchives(database: DatabaseSync, { changeAll, endRun, rooms, writeAsApp }: Deliveries, rules: TeamRules): ArchiveStore {
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
  const write = (sql: string, ...values: readonly SQLInputValue[]) => void database.prepare(sql).run(...values);
  const count = (from: string, bot: number) => Number(one(`select count(*) as count ${from}`, bot)?.["count"]);
  const openRuns = (bot: number) => all("select id from card_run where bot = ? and ended_ms is null order by id", bot).map(({ id }) => Number(id));

  const waitingOf = (bot: number): WaitingOfBot => ({
    cards: all(
      `select project.card_prefix, card.number, card.title, exists (select 1 from card_run where card_run.card = card.id and card_run.bot = ?1 and card_run.ended_ms is null) as has_run from card join project on project.id = card.project
        where card.removed_ms is null and card.place <> 'done' and (card.bot = ?1 or exists (select 1 from card_run where card_run.card = card.id and card_run.bot = ?1 and card_run.ended_ms is null)) order by card.id`,
      bot,
    ).map((row) => ({ key: `${row["card_prefix"]}-${row["number"]}`, title: String(row["title"]), hasOpenRun: row["has_run"] === 1 })),
    messagesOfUser: count(`${open} and ${ofUser}`, bot),
    otherMessages: count(`${others} and message.run is null and message.reminder is null`, bot),
    questions: count("from user_call where bot = ?1 and done_ms is null", bot),
    reminders: count("from own_reminder where bot = ?1 and sent_ms is null and cancelled_ms is null", bot) + count(`${others} and message.reminder is not null`, bot),
  });

  // The calls of bots in the turns that end. The author of a message outside a room is told by the queue.
  const callsOfBots = (bot: number): readonly Call[] =>
    all(
      `with ending as (select delivery.* ${others} and delivery.room is not null)
        select distinct author.id, author.project, calling.id as message from ending join mention on mention.bot = ending.bot join message as calling on calling.id = mention.message join bot as author on author.id = calling.author_bot
        where case ending.state when 'waiting' then mention.waits = 1 and calling.room = ending.room else mention.waits = 0 and mention.carried_by = ending.id end
          and author.removed_ms is null and author.removing_ms is null and author.archived_ms is null order by author.id, calling.id`,
      bot,
    ).map((row) => ({ author: Number(row["id"]), project: Number(row["project"]), message: Number(row["message"]) }));

  // One word for each author, also when it called more than once.
  function tellAuthors(bot: number, calls: readonly Call[], nowMilliseconds: number): void {
    const name = String(one("select name from bot where id = ?", bot)?.["name"]);
    Map.groupBy(calls, ({ author }) => author).forEach((messages, author) => {
      const [first] = messages;
      if (first) writeAsApp(first.project, author, rules.textOfArchived(name, messages.map(({ message }) => message)), nowMilliseconds);
    });
  }

  // The turn in a room ends for the calls of bots, and the ones of the user wait in a new one.
  function endOthers(bot: number, nowMilliseconds: number): void {
    const callsOfUser = all("select mention.message, mention.carried_by, message.room from mention join message on message.id = mention.message where mention.bot = ? and mention.waits = 1 and message.author = 'user'", bot);
    all(`select delivery.id ${others}`, bot).forEach(({ id }) => changeAll("delivery.id = ?", Number(id), rules.botArchived, nowMilliseconds));
    callsOfUser.forEach((row) => write("update mention set waits = 1, carried_by = ? where message = ? and bot = ?", row["carried_by"] ?? null, row["message"] ?? null, bot));
    new Set(callsOfUser.map(({ room }) => Number(room))).forEach((room) => rooms.deliver(room, bot));
  }

  function refusalOf(bot: number): ArchiveRefusal["kind"] | null {
    const busy = busyBecause(database, bot, "asking");
    if (busy) return busy;
    return one("select 1 from early_try where bot = ? and ended_ms is null", bot) ? "turnBeingRead" : null;
  }

  return {
    waitingOfBot: (bot) => (one("select 1 from bot where id = ? and removed_ms is null", bot) ? waitingOf(bot) : null),

    archiveBot: (bot, nowMilliseconds) =>
      inTransaction(database, () => {
        const saved = one("select archived_ms from bot where id = ? and removed_ms is null", bot);
        if (typeof saved?.["archived_ms"] === "number") return { kind: "alreadyArchived" };
        const refusal = refusalOf(bot);
        if (refusal) return { kind: refusal };
        const ended = waitingOf(bot);
        // First, so that nothing below writes to it.
        write("update bot set archived_ms = ?, pinned_ms = null, off_reason = null, off_by = null where id = ?", nowMilliseconds, bot);
        openRuns(bot).forEach((run) => endRun(run, runBotArchived, nowMilliseconds));
        const calls = callsOfBots(bot);
        endOthers(bot, nowMilliseconds);
        cancelRemindersOf(database, bot, nowMilliseconds);
        tellAuthors(bot, calls, nowMilliseconds);
        return { kind: "archived", ended };
      }),

    bringBackBot: (bot, nowMilliseconds) =>
      inTransaction(database, () => {
        const saved = one("select archived_ms from bot where id = ? and removed_ms is null", bot);
        if (!saved) return { kind: "notFound" };
        const isArchived = saved["archived_ms"] !== null;
        if (isArchived) {
          write("update bot set archived_ms = null where id = ?", bot);
          // What ended meanwhile is old now, so it isn't told all at once.
          write("update card_run set starter_told_ms = ? where started_by = ? and starter_told_ms is null and ended_ms is not null", nowMilliseconds, bot);
        }
        return { kind: isArchived ? "broughtBack" : "notArchived", messagesOfUser: waitingOf(bot).messagesOfUser };
      }),
  };
}
