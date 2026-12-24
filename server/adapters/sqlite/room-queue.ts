import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { Author, Change, Delivery, Resent } from "../../core/ports/deliveries.ts";
import type { LastWriter, Member, NewCall, RoomClosing, RoomRules, SavedRoomMessage } from "../../core/ports/rooms.ts";

export type RoomQueue = {
  readonly membersOf: (room: number) => readonly Member[];
  readonly post: (message: { readonly room: number; readonly author: Author; readonly text: string; readonly depth: number }, nowMilliseconds: number) => SavedRoomMessage;
  readonly textFor: (delivery: number, room: number, mark: string) => string;
  readonly settled: (before: Delivery, change: Change, room: number, nowMilliseconds: number) => Change;
  readonly follow: (before: Delivery, change: Change, room: number) => void;
  readonly undeliverableOf: (bot: number) => readonly { readonly delivery: number; readonly because: RoomClosing }[];
  readonly sendAgain: (delivery: number, room: number) => Resent;
  readonly deliver: (message: number, room: number, bot: number) => NewCall;
};

export function createRoomQueue(database: DatabaseSync, rules: RoomRules): RoomQueue {
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
  const insert = (sql: string, ...values: readonly SQLInputValue[]) => Number(database.prepare(sql).run(...values).lastInsertRowid);
  const write = (sql: string, ...values: readonly SQLInputValue[]) => void database.prepare(sql).run(...values);

  const membersOf = (room: number): readonly Member[] =>
    all("select bot.id, bot.name from member join bot on bot.id = member.bot where member.room = ? order by member.position", room).map((row) => ({ bot: Number(row["id"]), name: String(row["name"]) }));

  const waitingIn = (room: number, bot: number) => one("select id from delivery where room = ? and bot = ? and state = 'waiting'", room, bot)?.["id"];

  function deliver(message: number, room: number, bot: number): NewCall {
    const waiting = waitingIn(room, bot);
    if (waiting !== undefined) return { kind: "joinedWaitingCall", delivery: Number(waiting) };
    return { kind: "called", delivery: insert("insert into delivery (message, project, bot, room) select id, project, ?, room from message where id = ?", bot, message) };
  }

  const closingOf = (room: number): RoomClosing => (one("select 1 from room where id = ? and removed_ms is null", room) ? "leftRoom" : "roomRemoved");

  function joinWaiting(delivery: number, waiting: number): void {
    write(
      `update delivery set message = gone.message from delivery as gone join member on member.room = gone.room and member.bot = gone.bot
        where delivery.id = ? and gone.id = ? and gone.message <= member.seen`,
      waiting, delivery,
    );
  }

  function lastWriterOf(room: number): LastWriter | null {
    const row = one(
      "select bot.id, bot.removed_ms, member.bot as member from message join bot on bot.id = message.author_bot left join member on member.room = message.room and member.bot = bot.id where message.room = ? order by message.id desc limit 1",
      room,
    );
    if (!row) return null;
    const absence = row["removed_ms"] === null ? "left" : "removed";
    return { bot: Number(row["id"]), absence: row["member"] === null ? absence : null };
  }

  function callThoseLeft(room: number, bot: number): void {
    const left = one(
      `select message.id from member join message on message.room = member.room and message.id > max(member.seen, member.joined_after) join mention on mention.message = message.id and mention.bot = member.bot and mention.kind = 'call'
        where member.room = ? and member.bot = ? and not exists (select 1 from delivery where delivery.message = message.id and delivery.bot = member.bot) order by message.id limit 1`,
      room, bot,
    );
    if (left) deliver(Number(left["id"]), room, bot);
  }

  return {
    membersOf,
    deliver,

    post: ({ room, author, text, depth }, nowMilliseconds) => {
      const calls = rules.callsOf({ author, text, depth, members: membersOf(room), lastWriter: lastWriterOf(room) });
      const message = insert("insert into message (project, author, author_bot, text, created_ms, room, depth) select project, ?, ?, ?, ?, id, ? from room where id = ?", author.kind, author.kind === "bot" ? author.bot : null, text, nowMilliseconds, depth, room);
      calls.mentions.forEach(({ bot, kind }, position) => {
        write("insert into mention (message, bot, position, kind) values (?, ?, ?, ?)", message, bot, position, kind);
        if (kind === "call") deliver(message, room, bot);
      });
      return { kind: "saved", message, ...calls };
    },

    textFor: (delivery, room, mark) => {
      const row = one("select delivery.message, delivery.bot, bot.name as reader, room.name as room, member.seen, member.joined_after from delivery join bot on bot.id = delivery.bot join room on room.id = delivery.room join member on member.room = delivery.room and member.bot = delivery.bot where delivery.id = ?", delivery);
      if (!row) throw new Error(`The delivery ${delivery} is for a bot that isn't in its room`);
      const [bot, call, seen] = [Number(row["bot"]), Number(row["message"]), Number(row["seen"])];
      const messages = all(
        `select message.id, message.author, message.author_bot, message.depth, message.text, bot.name, mention.kind,
          exists (select 1 from delivery as earlier where earlier.room = ?2 and earlier.bot = ?1 and earlier.id <> ?5 and earlier.session is not null and earlier.read_to >= message.id) as was_sent
          from message left join bot on bot.id = message.author_bot left join mention on mention.message = message.id and mention.bot = ?1
          where message.room = ?2 and (message.id > ?3 or message.id = ?4) order by message.id`,
        bot, room, seen, call, delivery,
      ).map((message) => ({
        id: Number(message["id"]),
        from: String(message["name"] ?? message["author"]),
        isOwn: message["author_bot"] === bot,
        callsReader: message["kind"] === "call" && Number(message["id"]) > Number(row["joined_after"]),
        mayBeRepeated: message["was_sent"] === 1,
        depth: Number(message["depth"]),
        text: String(message["text"]),
      }));
      const members = all("select bot.name, bot.description from member join bot on bot.id = member.bot where member.room = ? order by member.position", room).map((member) => ({ name: String(member["name"]), description: String(member["description"]) }));
      const written = rules.roomTextOf({ mark, room: String(row["room"]), reader: String(row["reader"]), members, messages, hasJustJoined: seen < Number(row["joined_after"]), seen, call });
      if (!written) throw new Error(`The delivery ${delivery} has no message for its bot`);
      write("update delivery set read_from = ?, read_to = ?, answer_depth = ? where id = ?", seen, written.readTo, written.answerDepth, delivery);
      return written.text;
    },

    settled: (before, change, room, nowMilliseconds) => {
      const { delivery } = change;
      if (before.state === "waiting" || delivery.state !== "waiting") return change;
      const row = one("select delivery.bot, member.bot as member from delivery left join member on member.room = delivery.room and member.bot = delivery.bot where delivery.id = ?", delivery.id);
      const because = row?.["member"] === null ? closingOf(room) : "joinedCall";
      if (because === "joinedCall" && waitingIn(room, Number(row?.["bot"])) === undefined) return change;
      return rules.closed(because)(delivery, nowMilliseconds) ?? change;
    },

    undeliverableOf: (bot) =>
      all(
        `select delivery.id, delivery.room, member.bot as member from delivery left join member on member.room = delivery.room and member.bot = delivery.bot join message on message.id = delivery.message
          where delivery.bot = ? and delivery.state = 'waiting' and delivery.room is not null and (member.bot is null or message.room is not delivery.room or message.author_bot is delivery.bot)`,
        bot,
      ).map((row) => ({ delivery: Number(row["id"]), because: row["member"] === null ? closingOf(Number(row["room"])) : "notInRoom" })),

    follow: (before, { delivery, arrivedLate }, room) => {
      const row = one("select bot, read_from, read_to from delivery where id = ?", delivery.id);
      const bot = Number(row?.["bot"]);
      if (arrivedLate || delivery.state === "arrived") {
        write("update member set seen = max(seen, ?) where room = ? and bot = ?", Number(row?.["read_to"]), room, bot);
        callThoseLeft(room, bot);
      }
      const waiting = delivery.reason?.kind === "joinedCall" ? waitingIn(room, bot) : undefined;
      if (waiting !== undefined) joinWaiting(delivery.id, Number(waiting));
      const isLost = before.state === "arrived" && delivery.state === "unconfirmed";
      if (isLost) write("update member set seen = ? where room = ? and bot = ? and seen = ?", Number(row?.["read_from"]), room, bot, Number(row?.["read_to"]));
    },

    sendAgain: (delivery, room) => {
      const row = one("select delivery.message, delivery.bot from delivery join member on member.room = delivery.room and member.bot = delivery.bot where delivery.id = ?", delivery);
      if (!row) return { kind: "notMember" };
      const call = deliver(Number(row["message"]), room, Number(row["bot"]));
      if (call.kind === "joinedWaitingCall") joinWaiting(delivery, call.delivery);
      return call;
    },
  };
}
