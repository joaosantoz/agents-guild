import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { WrittenAfter } from "../../core/ports/works.ts";
import { shownRoom, threadOf } from "./threads.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;
type Written = WrittenAfter & { readonly delivery: number; readonly wasSent: boolean };

const longestStart = 300;

// What ended before the question can't have a message that was written after it. In a room, only a message that called the bot counts.
const writtenToBot = (which: string): string => `with turn as (select id, message, room, state from delivery where bot = ?1 and ended_ms is null union all select id, message, room, state from delivery where bot = ?1 and ended_ms >= ?2 and state <> 'cancelled'),
  said as (
    select turn.id as delivery, turn.state, message.id as message from turn join message on message.id = turn.message where turn.room is null and message.author = 'user' and message.run is null
    union select turn.id, turn.state, message.id from turn join mention on mention.carried_by = turn.id and mention.waits = 0 join message on message.id = mention.message where turn.room is not null and message.author = 'user'
    union select turn.id, turn.state, message.id from turn join mention on mention.bot = ?1 and mention.waits = 1 join message on message.id = mention.message and message.room = turn.room where turn.state = 'waiting' and message.author = 'user')
  select said.*, exists (select 1 from mark where mark.delivery = said.delivery and mark.refused_ms is null) as was_sent, exists (select 1 from early_try where early_try.delivery = said.delivery and early_try.ended_ms is null) as is_early
  from said join message on message.id = said.message where message.created_ms > ?2 ${which} order by message.id desc, said.delivery desc`;

function stateOf({ state, is_early: isEarly }: Row): WrittenAfter["state"] {
  if (isEarly === 1 || state === "sending" || state === "arrived") return "inTurn";
  if (state === "waiting") return "waits";
  return state === "finished" ? "notTheAnswer" : "cut";
}

const isPending = ({ state }: WrittenAfter): boolean => state === "waits" || state === "inTurn";

// The messages of the user to this bot after the question, the newest first. They are read one by one, because most of the time the first one is enough.
function* writtenAfter(database: DatabaseSync, bot: number, askedAtMilliseconds: number, which = ""): Generator<Written> {
  const before = database.prepare("select message from delivery where repeated_as = ?");
  const messageOf = database.prepare(`select message.id, message.created_ms, substr(message.text, 1, ${longestStart}) as text, ${shownRoom} as room, room.first_message as thread from message left join room on room.id = message.room where message.id = ?`);
  // A message that is sent again, or that goes on after a crash, is a copy. The hour that counts is the one of what the user wrote.
  const firstOf = (message: number): number => {
    const copied = before.get(message)?.["message"];
    return typeof copied === "number" ? firstOf(copied) : message;
  };
  for (const row of database.prepare(writtenToBot(which)).iterate(bot, askedAtMilliseconds)) {
    const first = messageOf.get(firstOf(Number(row["message"])));
    if (!first || Number(first["created_ms"]) <= askedAtMilliseconds) continue;
    yield {
      message: Number(first["id"]), atMilliseconds: Number(first["created_ms"]), text: String(first["text"]), state: stateOf(row), ...(typeof first["room"] === "number" && { room: first["room"], ...threadOf(first) }),
      delivery: Number(row["delivery"]), wasSent: row["was_sent"] === 1,
    };
  }
}

const firstIn = (written: Generator<Written>, isWanted: (one: Written) => boolean): Written | null => {
  for (const one of written) if (isWanted(one)) return one;
  return null;
};

export function lastWrittenAfter(database: DatabaseSync, bot: number, askedAtMilliseconds: number): WrittenAfter | null {
  const last = firstIn(writtenAfter(database, bot, askedAtMilliseconds, "and said.state in ('waiting', 'sending', 'arrived')"), isPending) ?? firstIn(writtenAfter(database, bot, askedAtMilliseconds), () => true);
  if (!last) return null;
  const { delivery: _delivery, wasSent: _wasSent, ...written } = last;
  return written;
}

// The delivery of the last message of the user that reached the bot after the question.
export const reachedAfter = (database: DatabaseSync, bot: number, askedAtMilliseconds: number): number | null => firstIn(writtenAfter(database, bot, askedAtMilliseconds), ({ wasSent }) => wasSent)?.delivery ?? null;
