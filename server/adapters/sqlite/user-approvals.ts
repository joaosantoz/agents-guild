import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { Author } from "../../core/ports/deliveries.ts";
import type { ListedUserMessage, MessageProblem, NewRecord, RecordedApproval, UserMessage, WaitingApproval } from "../../core/ports/user-approvals.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

export const recordApprovals = "record approvals";

const numberOrNull = (value: SQLOutputValue | undefined) => (typeof value === "number" ? value : null);

function authorOf(row: Row): Author {
  if (row["question_author"] === "bot") return { kind: "bot", bot: Number(row["question_bot"]) };
  return { kind: row["question_author"] === "user" ? "user" : "app" };
}

const recordedOf = (row: Row): RecordedApproval => ({
  change: Number(row["change"]),
  recordedBy: Number(row["author_bot"]),
  recordedAtMilliseconds: Number(row["created_ms"]),
  message: Number(row["message"]),
  room: numberOrNull(row["room"]),
  thread: numberOrNull(row["thread"]),
  words: String(row["words"]),
  writtenAtMilliseconds: Number(row["written_ms"]),
  question: row["question"] === null ? null : { message: Number(row["question"]), author: authorOf(row), text: String(row["question_words"]) },
});

const recorded = `select user_approval.*, card_change.author_bot, card_change.created_ms, first.text as words, first.created_ms as written_ms,
  coalesce(room.parent, room.id) as room, room.first_message as thread, asked.text as question_words, asked.author as question_author, asked.author_bot as question_bot
  from user_approval join card_change on card_change.id = user_approval.change join message as first on first.id = user_approval.written_as
  left join room on room.id = first.room left join message as asked on asked.id = user_approval.question`;

// The first number of a message that was sent again after a failure. The text to go on after a crash is of the app, so it has no words of the user.
const firstOf = (message: string) => `(with recursive sent (id) as (select ${message} union select delivery.message from delivery join sent on delivery.repeated_as = sent.id where not exists (select 1 from delivery as next where next.message = sent.id and next.continues is not null)) select min(id) from sent)`;

// In the conversation of the bot ?1, or in a room where it was when the user wrote.
const arrivedAt = "exists (select 1 from delivery where delivery.message = message.id and delivery.bot = ?1 and delivery.arrived_ms is not null)";
const isInConversation = "message.room is null and message.run is null and exists (select 1 from delivery where delivery.message = message.id and delivery.bot = ?1)";
const isInItsRoom = "exists (select 1 from member where member.room = message.room and member.bot = ?1 and member.joined_after < message.id)";

// The last text of the bot ?2, with the ones of later turns. The later texts of a room are messages of it.
const inConversation = `select max(id) as id from (select answer as id from delivery where bot = ?2 and room is null and answer < ?1
  union all select later_answer.message from later_answer join delivery on delivery.id = later_answer.delivery where delivery.bot = ?2 and delivery.room is null and later_answer.message < ?1)`;
// The user could read a text that wasn't saved yet.
const wasWriting = "select 1 from delivery where bot = ?1 and room is null and message < ?2 and sending_ms <= ?3 and (ended_ms is null or ended_ms > ?3) limit 1";

export function createUserApprovals(database: DatabaseSync) {
  const one = (sql: string, ...values: readonly (number | null)[]) => database.prepare(sql).get(...values);
  const all = (sql: string, ...values: readonly (number | null)[]) => database.prepare(sql).all(...values);

  function questionBefore(bot: number, first: Row): UserMessage["question"] {
    const [id, room] = [Number(first["id"]), numberOrNull(first["room"])];
    const quoted = numberOrNull(first["quoted"]);
    const inRoom = "select max(id) as id from message where room = ?2 and author = 'bot' and id < ?1";
    if (quoted === null && room === null && one(wasWriting, bot, id, Number(first["created_ms"]))) return null;
    const before = quoted ?? numberOrNull(one(room === null ? inConversation : inRoom, id, room ?? bot)?.["id"]);
    // The first message of a thread is the question of the first answer in it.
    const asked = before ?? (room === null ? null : numberOrNull(one("select first.id from room join message as first on first.id = room.first_message where room.id = ? and first.author = 'bot'", room)?.["id"]));
    const text = asked === null ? undefined : one("select text from message where id = ?", asked)?.["text"];
    return asked === null || text === undefined ? null : { id: asked, text: String(text) };
  }

  return {
    // Of the approval with this number, or of the user who confirmed one.
    recordOf: (approval: number): RecordedApproval | null => {
      const row = one(`${recorded} where user_approval.change = ?1 or user_approval.confirmed_by = ?1`, approval);
      return row ? recordedOf(row) : null;
    },

    // Any newer decision about the approval ends the wait.
    waitingOf: (card: number): WaitingApproval | null => {
      const row = one(`${recorded} where user_approval.change = (select max(id) from card_change where card = ? and field = 'approval') and user_approval.confirmed_by is null and (is_older = 1 or lacks_key = 1)`, card);
      return row ? { ...recordedOf(row), waitsBecause: [...(row["is_older"] === 1 ? ["cardChanged" as const] : []), ...(row["lacks_key"] === 1 ? ["noKey" as const] : [])] } : null;
    },

    messageFor: (bot: number, project: number, id: number): UserMessage | MessageProblem => {
      const row = one(`select message.author, message.room, ${arrivedAt} as has_arrived, ${firstOf("message.id")} as first from message where message.id = ?2 and message.project = ?3 and ((${isInConversation}) or ${isInItsRoom})`, bot, id, project);
      if (!row) return { kind: "messageNotFound" };
      if (row["author"] !== "user") return { kind: "messageNotOfUser" };
      if (row["room"] === null && row["has_arrived"] !== 1) return { kind: "messageNotArrived" };
      const first = one("select id, text, created_ms, room, quoted, request from message where id = ?", Number(row["first"]));
      // Only the page gives an identifier to a message.
      if (!first || first["request"] === null) return { kind: "messageNotFromPage" };
      return { id, writtenAs: Number(first["id"]), text: String(first["text"]), writtenAtMilliseconds: Number(first["created_ms"]), question: questionBefore(bot, first) };
    },

    changedAt: (card: number): number =>
      Number(one("select max(created_ms) as at from card_change where card = ? and (field in ('created', 'title', 'details', 'done_when') or (field = 'approval' and value is not 'waits'))", card)?.["at"]),

    otherCards: (message: UserMessage | MessageProblem, card: number): readonly number[] =>
      "kind" in message
        ? []
        : all(
            `select distinct card.number from user_approval join card on card.id = user_approval.card
            where user_approval.written_as = ? and user_approval.card <> ? and (user_approval.confirmed_by is not null or (is_older = 0 and lacks_key = 0)) order by card.number`,
            message.writtenAs, card,
          ).map(({ number }) => Number(number)),

    save: (change: number, card: number, { message, waitsBecause }: NewRecord): void =>
      void database
        .prepare("insert into user_approval (change, card, message, written_as, question, is_older, lacks_key) values (?, ?, ?, ?, ?, ?, ?)")
        .run(change, card, message.id, message.writtenAs, message.question?.id ?? null, Number(waitsBecause.includes("cardChanged")), Number(waitsBecause.includes("noKey"))),

    confirm: (change: number, by: number): void => void database.prepare("update user_approval set confirmed_by = ? where change = ?").run(by, change),

    // The newest first. `room` is null for the conversation of the bot.
    messagesOfUser: (bot: number, room: number | null, limit: number): readonly ListedUserMessage[] =>
      all(
        `select message.id, message.text, first.created_ms, room.parent is not null as is_in_thread
        from message join message as first on first.id = ${firstOf("message.id")} left join room on room.id = message.room
        where message.author = 'user' and first.request is not null and ${room === null ? `?2 is null and ${isInConversation} and ${arrivedAt}` : `message.room in (select id from room where id = ?2 or parent = ?2) and ${isInItsRoom}`}
        order by message.id desc limit ?3`,
        bot, room, limit,
      ).map((row) => ({ id: Number(row["id"]), text: String(row["text"]), createdAtMilliseconds: Number(row["created_ms"]), isInThread: row["is_in_thread"] === 1 })),
  };
}
