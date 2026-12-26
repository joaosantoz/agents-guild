import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import { reasonTexts, stopTexts } from "../../core/ports/deliveries.ts";
import type { InboxStore, UserCall } from "../../core/ports/inbox.ts";
import { cardMessageColumns, cardMessageOf, joinCardMessage } from "./card-messages.ts";
import { checkOfRun } from "./check-runs.ts";
import { inTransaction } from "./rows.ts";
import type { LastWords } from "../../core/ports/works.ts";
import { lastWordsOf } from "./last-words.ts";
import { lastWrittenAfter } from "./written-after.ts";
import { shownRoom, threadOf } from "./threads.ts";
import type { WaitingFor } from "../../core/ports/bot-orders.ts";
import { offReasonOf } from "./sessions.ts";

const longestStart = 300;

type Row = Readonly<Record<string, SQLOutputValue>>;

function placeOf(row: Row): UserCall["place"] {
  if (row["card"] !== null) return { kind: "card", number: Number(row["card"]) };
  if (row["room"] === null) return { kind: "chat", delivery: Number(row["delivery"]) };
  return { kind: "room", room: Number(row["room"]), ...threadOf(row), delivery: row["delivery"] === null ? null : Number(row["delivery"]), message: Number(row["answer"]) };
}

const hasFailed = (row: Row): boolean => row["state"] === "failed" || row["state"] === "interrupted";

function wordsIn(row: Row): { readonly lastWords?: LastWords } {
  const lastWords = lastWordsOf(row);
  return lastWords ? { lastWords } : {};
}

export function createInboxStore(database: DatabaseSync, longestWaitMilliseconds: number): InboxStore {
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const run = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).run(...values);

  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);

  const waitingOfBot = database.prepare(
    "select count(distinct card_run.card) as cards, count(*) filter (where delivery.room is null and message.run is null) as messages, count(distinct delivery.room) as rooms from delivery join message on message.id = delivery.message left join card_run on card_run.id = message.run where delivery.bot = ? and delivery.state = 'waiting'",
  );

  function waitingFor(bot: number): WaitingFor {
    const row = waitingOfBot.get(bot);
    return { cards: Number(row?.["cards"]), messages: Number(row?.["messages"]), rooms: Number(row?.["rooms"]) };
  }

  const writtenIn = (row: Row) => {
    const written = lastWrittenAfter(database, Number(row["bot"]), Number(row["asked_ms"]));
    return written ? { written } : {};
  };

  return {
    troubles: (nowMilliseconds) => ({
      ended: all(
        `select delivery.id, delivery.bot, ${shownRoom} as room, room.first_message as thread, delivery.message, delivery.state, delivery.reason, delivery.reason_detail, delivery.ended_ms, substr(message.text, 1, 200) as text, ${cardMessageColumns} from delivery join message on message.id = delivery.message join bot on bot.id = delivery.bot left join room on room.id = delivery.room ${joinCardMessage}
          where delivery.state in ('failed', 'interrupted') and delivery.inbox_done_ms is null and bot.removed_ms is null and coalesce(delivery.reason, '') not in (?, ?, ?, ?) and (coalesce(delivery.reason, '') not in (?, ?) or exists (select 1 from session where session.id = delivery.session and session.ended_ms is null)) and (delivery.state = 'failed' or delivery.room is not null or message.author <> 'bot') order by delivery.bot, delivery.id`,
        reasonTexts.gaveUp, reasonTexts.botRemoved, reasonTexts.botArchived, reasonTexts.receivedInTurn, ...stopTexts,
      ).map((row) => ({
        bot: Number(row["bot"]),
        delivery: Number(row["id"]),
        room: row["room"] === null ? null : Number(row["room"]),
        ...threadOf(row),
        message: row["room"] === null ? null : Number(row["message"]),
        state: row["state"] === "failed" ? "failed" : "interrupted",
        wasStopped: stopTexts.some((text) => text === row["reason"]),
        reason: [row["reason"], row["reason_detail"]].filter((part) => part !== null).join(": "),
        text: String(row["text"]),
        ...cardMessageOf(row),
        endedAtMilliseconds: Number(row["ended_ms"]),
      })),
      off: all("select id, off_reason, off_by, off_at_limit, off_at_choice, off_without_choice, coalesce((select created_ms from bot_order where bot_order.id = bot.off_by), (select max(ended_ms) from session where session.bot = bot.id), created_ms) as since from bot where archived_ms is null and (off_reason is not null or off_by is not null) and is_on = 0 and removed_ms is null and removing_ms is null order by id")
        .map((row) => ({ bot: Number(row["id"]), reason: offReasonOf(row) ?? "opened too often", ...(row["off_by"] !== null && { waiting: waitingFor(Number(row["id"])) }), sinceMilliseconds: Number(row["since"]) })),
      pairs: all("select first_bot, second_bot, held_ms from pair_hold join bot as first on first.id = first_bot join bot as second on second.id = second_bot where released_ms is null and first.removed_ms is null and second.removed_ms is null order by pair_hold.id")
        .map((row) => ({ bot: Number(row["first_bot"]), other: Number(row["second_bot"]), sinceMilliseconds: Number(row["held_ms"]) })),
      longWaits: all("select id, bot, stuck_ms from delivery where ended_ms is null and state in ('waiting', 'sending') and stuck_ms <= ? order by bot, id", nowMilliseconds - longestWaitMilliseconds)
        .map((row) => ({ bot: Number(row["bot"]), delivery: Number(row["id"]), sinceMilliseconds: Number(row["stuck_ms"]) })),
    }),

    calls: () =>
      database
        .prepare(`select user_call.*, ${shownRoom} as room, room.first_message as thread, coalesce(user_call.message, later_answer.message, later_answer.continues, delivery.answer) as answer, card.number as card from user_call left join later_answer on later_answer.id = user_call.later left join delivery on delivery.id = user_call.delivery left join message on message.id = user_call.message left join card_change on card_change.id = user_call.card_change left join card on card.id = card_change.card left join room on room.id = coalesce(delivery.room, message.room) where user_call.done_ms is null order by user_call.id`)
        .all()
        .map((row) => ({ id: Number(row["id"]), project: Number(row["project"]), bot: Number(row["bot"]), place: placeOf(row), paragraph: String(row["paragraph"]), createdAtMilliseconds: Number(row["created_ms"]) })),

    questions: () =>
      all(`select card.project, card.number, card_run.id, card_run.bot, card_run.version, card_result.text, card_run.asked_ms, case when length(card_run.words_text) > ${longestStart} then 'cut' else card_run.words end as words, substr(card_run.words_text, 1, ${longestStart}) as words_text, card_run.words_ms from card_run join card on card.id = card_run.card left join card_result on card_result.id = card_run.question where card_run.state = 'needs user' and ${checkOfRun} is null order by card_run.asked_ms, card_run.id`)
        .map((row) => ({ project: Number(row["project"]), number: Number(row["number"]), run: Number(row["id"]), question: Number(row["version"]), bot: Number(row["bot"]), text: typeof row["text"] === "string" ? row["text"] : null, sinceMilliseconds: Number(row["asked_ms"]), ...writtenIn(row), ...wordsIn(row) })),

    pendingChecks: () =>
      all("select card.number, card.title, card_run.bot, card_run.asked_ms, check_run.state from card_run join card on card.id = card_run.card join check_run on check_run.id = (select max(id) from check_run where run = card_run.id) where card_run.state = 'needs user' and check_run.was_returned = 0 and check_run.ended_ms is not null order by card_run.asked_ms, card_run.id")
        .map((row) => ({ kind: row["state"] === "failed" ? "checkFailed" : "checkNeedsUser", bot: Number(row["bot"]), card: { number: Number(row["number"]), title: String(row["title"]) }, sinceMilliseconds: Number(row["asked_ms"]) })),

    closeCall: (call, nowMilliseconds) => {
      const row = one("select user_call.bot, coalesce(delivery.room, message.room) as room, card_change.card from user_call left join delivery on delivery.id = user_call.delivery left join message on message.id = user_call.message left join card_change on card_change.id = user_call.card_change where user_call.id = ?", call);
      if (!row) return "notFound";
      run(
        `update user_call set done_ms = ? where done_ms is null and bot = ? and id <= ? and (select card from card_change where id = user_call.card_change) is ?
          and coalesce((select room from delivery where id = user_call.delivery), (select room from message where id = user_call.message)) is ?`,
        nowMilliseconds, Number(row["bot"]), call, row["card"] ?? null, row["room"] ?? null,
      );
      return "closed";
    },

    closeDelivery: (delivery, nowMilliseconds) => {
      const row = one("select state from delivery where id = ?", delivery);
      if (!row) return "notFound";
      if (!hasFailed(row)) return "notEnded";
      run("update delivery set inbox_done_ms = coalesce(inbox_done_ms, ?) where id = ?", nowMilliseconds, delivery);
      return "closed";
    },

    repeat: (delivery, nowMilliseconds) =>
      inTransaction(database, () => {
        const row = one("select delivery.*, message.run, bot.removed_ms, bot.removing_ms, bot.archived_ms from delivery join message on message.id = delivery.message join bot on bot.id = delivery.bot where delivery.id = ?", delivery);
        if (!row) return { kind: "notFound" };
        if (row["room"] !== null) return { kind: "inRoom" };
        if (row["run"] !== null) return { kind: "ofRun" };
        if (!hasFailed(row)) return { kind: "notEnded" };
        if (row["repeated_as"] !== null) return { kind: "sent", message: Number(row["repeated_as"]) };
        if (row["removed_ms"] !== null || row["removing_ms"] !== null) return { kind: "botRemoved" };
        if (row["archived_ms"] !== null) return { kind: "botArchived" };
        const message = Number(run("insert into message (project, author, author_bot, text, quoted, depth, reminder, created_ms) select project, author, author_bot, text, quoted, depth, reminder, ? from message where id = ?", nowMilliseconds, Number(row["message"])).lastInsertRowid);
        run("insert into message_image (message, position, image) select ?, position, image from message_image where message = ?", message, Number(row["message"]));
        run("insert into delivery (message, project, bot) values (?, ?, ?)", message, Number(row["project"]), Number(row["bot"]));
        run("update delivery set repeated_as = ?, inbox_done_ms = coalesce(inbox_done_ms, ?) where id = ?", message, nowMilliseconds, delivery);
        return { kind: "sent", message };
      }),
  };
}
