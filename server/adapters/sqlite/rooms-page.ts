import { imagesInWords, type ShownImage } from "../../core/ports/images.ts";
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import type { Work } from "../../core/ports/background.ts";
import type { DeliveryState } from "../../core/ports/deliveries.ts";
import { inLines, longestLooked } from "../../core/ports/one-line.ts";
import type { OpenRoomCall, RoomCallState, RoomPlace, RoomsPageStore, SavedRoomLine } from "../../core/ports/rooms-page.ts";
import { shownImages } from "./message-images.ts";
import { shownQuotes } from "./quotes.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

const textOrNull = (value: SQLOutputValue | undefined): string | null => (typeof value === "string" ? value : null);
const numberOrNull = (value: SQLOutputValue | undefined): number | null => (typeof value === "number" ? value : null);
const numbersIn = (value: SQLOutputValue | undefined): readonly number[] => JSON.parse(String(value)) as readonly number[];

const ranges: Readonly<Record<RoomPlace["kind"], string>> = {
  newest: "message.id > ?2 order by message.id desc",
  before: "message.id < ?2 order by message.id desc",
  after: "message.id > ?2 order by message.id",
};

const deliveryOfCall = "case mention.waits when 1 then (select id from delivery where room = message.room and bot = mention.bot and state = 'waiting') else mention.carried_by end";

function callOf(row: Row): RoomCallState {
  return {
    bot: Number(row["bot"]),
    name: String(row["name"]),
    kind: row["kind"] === "call" ? "call" : "over the limit",
    delivery: numberOrNull(row["delivery"]),
    state: textOrNull(row["state"]) as DeliveryState | null,
    reason: textOrNull(row["reason"]),
    detail: textOrNull(row["reason_detail"]),
  };
}

const workOf = (row: Row): Work => ({ key: String(row["key"]), kind: row["kind"] === "command" ? "command" : "subagent", name: textOrNull(row["name"]), startedAtMilliseconds: Number(row["started_ms"]) });

function authorOf(row: Row): SavedRoomLine["author"] {
  if (row["author"] === "bot") return { kind: "bot", bot: Number(row["author_bot"]), name: String(row["name"]) };
  return { kind: row["author"] === "user" ? "user" : "app", name: null };
}

const openCallOf = (row: Row): OpenRoomCall => ({
  bot: Number(row["bot"]), delivery: Number(row["id"]), message: Number(row["message"]), state: String(row["state"]) as DeliveryState, reason: textOrNull(row["reason"]), detail: textOrNull(row["reason_detail"]), waitingMessages: Number(row["waiting_messages"]),
});

// Which later text of its answer a message is, from 1. A silent turn has no message and doesn't count.
const placeOfContinuation = "(select (select count(*) from later_answer as earlier where earlier.delivery = later_answer.delivery and earlier.message is not null and earlier.id <= later_answer.id) from later_answer where later_answer.message = message.id)";

const lineColumns = `message.id, message.created_ms, message.author, message.author_bot, message.text, message.quoted, ${placeOfContinuation} as continuation, bot.name`;

const imagesOfLine = (images?: readonly ShownImage[]) => (images ? { images } : {});

export function createRoomsPageStore(database: DatabaseSync, mostLaterTexts: number): RoomsPageStore {
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
  const beginnings = new Map<number, { readonly message: number; readonly text: string }>();

  // The page asks for the rooms at each change, and the text of a message never changes.
  function beginningOf(room: number, message: number): string {
    const known = beginnings.get(room);
    if (known?.message === message) return known.text;
    const [row] = all(`select substr(ltrim(text, char(9, 10, 13, 32)), 1, ${longestLooked}) as text from message where id = ?`, message);
    const text = inLines(String(row?.["text"] ?? "")) || imagesInWords(shownImages(database, [message]).get(message)?.length ?? 0);
    beginnings.set(room, { message, text });
    return text;
  }

  function linesOf(rows: readonly Row[]): readonly SavedRoomLine[] {
    const ids = JSON.stringify(rows.map(({ id }) => id));
    const works = Map.groupBy(all("select * from left_work where message in (select value from json_each(?)) order by message, position", ids), ({ message }) => Number(message));
    const calls = all(
      `select called.*, delivery.state, delivery.reason, delivery.reason_detail from (
        select mention.message, mention.bot, mention.position, mention.kind, bot.name, ${deliveryOfCall} as delivery
        from mention join message on message.id = mention.message join bot on bot.id = mention.bot
        where mention.message in (select value from json_each(?1)) and mention.kind <> 'name'
      ) as called left join delivery on delivery.id = called.delivery order by called.message, called.position`,
      ids,
    );
    const quotes = shownQuotes(database, rows.filter(({ quoted }) => quoted !== null).map(({ id }) => Number(id)));
    const images = shownImages(database, rows.map(({ id }) => Number(id)));
    const threads = new Map(all(
      `select room.first_message, count(*) as messages, max(message.created_ms) as last_ms, (select max(id) from message where message.room = room.id) as last_message
        from room join message on message.room = room.id and message.author <> 'app' where room.first_message in (select value from json_each(?)) group by room.id`,
      ids,
    ).map((row) => [Number(row["first_message"]), { messages: Number(row["messages"]), lastMessage: Number(row["last_message"]), lastAtMilliseconds: Number(row["last_ms"]) }]));
    const byMessage = Map.groupBy(calls, ({ message }) => Number(message));
    return rows.map((row) => ({ id: Number(row["id"]), atMilliseconds: Number(row["created_ms"]), author: authorOf(row), text: String(row["text"]), quote: quotes.get(Number(row["id"])) ?? null, ...imagesOfLine(images.get(Number(row["id"]))), isContinuation: row["continuation"] !== null, isLastContinuation: row["continuation"] === mostLaterTexts, calls: (byMessage.get(Number(row["id"])) ?? []).map(callOf), leftWork: (works.get(Number(row["id"])) ?? []).map(workOf), thread: threads.get(Number(row["id"])) ?? null }));
  }

  function linesIn(room: number, place: RoomPlace, limit: number): readonly SavedRoomLine[] {
    return linesOf(all(`select ${lineColumns} from message left join bot on bot.id = message.author_bot where message.room = ?1 and ${ranges[place.kind]} limit ?3`, room, place.kind === "newest" ? 0 : place.message, limit));
  }

  return {
    summaries: () => {
      const open = Map.groupBy(all(`select id, room, bot, message, state, reason, reason_detail,
        (select count(*) from mention join message on message.id = mention.message where delivery.state = 'waiting' and mention.bot = delivery.bot and mention.waits = 1 and message.room = delivery.room) as waiting_messages
        from delivery indexed by delivery_open where ended_ms is null and room is not null order by id`), ({ room }) => Number(room));
      const threads = Map.groupBy(all("select id, parent, first_message from room where parent is not null and id in (select value from json_each(?)) order by id", JSON.stringify([...open.keys()])), ({ parent }) => Number(parent));
      return all(
        `select room.id, room.project, room.name as room_name, last.id as last_message, last.author, last.author_bot, bot.name, last.created_ms,
          (select json_group_array(member.bot order by member.position) from member join bot as inside on inside.id = member.bot where member.room = room.id and inside.archived_ms is null) as members,
          (select coalesce(max((select max(id) from message where message.room = thread.id)), 0) from room as thread where thread.parent = room.id) as last_thread_message,
          (select coalesce(max((select max(id) from delivery where delivery.room = member.room and delivery.bot = member.bot)), 0) from member where member.room = room.id) as last_call
          from room left join message as last on last.id = (select max(id) from message where message.room = room.id) left join bot on bot.id = last.author_bot
          where room.removed_ms is null and room.parent is null order by room.id`,
      ).map((room) => ({
        id: Number(room["id"]),
        project: Number(room["project"]),
        name: String(room["room_name"]),
        members: numbersIn(room["members"]),
        lastMessage: Number(room["last_message"] ?? 0),
        lastLine: room["last_message"] === null ? null : { author: authorOf(room), atMilliseconds: Number(room["created_ms"]), text: beginningOf(Number(room["id"]), Number(room["last_message"])) },
        lastCall: Number(room["last_call"]),
        openCalls: (open.get(Number(room["id"])) ?? []).map(openCallOf),
        lastThreadMessage: Number(room["last_thread_message"]),
        openThreads: (threads.get(Number(room["id"])) ?? []).map((thread) => ({ thread: Number(thread["id"]), first: Number(thread["first_message"]), openCalls: (open.get(Number(thread["id"])) ?? []).map(openCallOf) })),
      }));
    },

    lines: (room, place, limit) => {
      if (!all("select 1 from room where id = ? and removed_ms is null and parent is null", room).length) return null;
      return linesIn(room, place, limit);
    },

    threadLines: (first, place, limit) => {
      const [thread] = all("select thread.id from message join room on room.id = message.room left join room as thread on thread.first_message = message.id where message.id = ? and room.removed_ms is null and room.parent is null", first);
      if (!thread) return null;
      const [message] = linesOf(all(`select ${lineColumns} from message left join bot on bot.id = message.author_bot where message.id = ?`, first));
      return message ? { first: message, lines: thread["id"] === null ? [] : linesIn(Number(thread["id"]), place, limit) } : null;
    },
  };
}
