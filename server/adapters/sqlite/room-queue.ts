import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { Author, Change, Delivery, Reason, Resent } from "../../core/ports/deliveries.ts";
import type { FirstMessage, LastWriter, Member, NewCall, PostedMessage, RoomCalls, RoomClosing, RoomRules, TurnBeginning } from "../../core/ports/rooms.ts";
import type { SentImage } from "../../core/ports/images.ts";
import type { MessageImages } from "./message-images.ts";
import type { Quotes } from "./quotes.ts";
import { shownRoomName } from "./threads.ts";

type NewPost = { readonly room: number; readonly author: Author; readonly text: string; readonly depth: number; readonly quoted?: number | null };

export const keepingFailed = (delivery: string): string => `carried_by = case when exists (select 1 from delivery where id = mention.carried_by and state in ('failed', 'interrupted')) then carried_by else ${delivery} end`;

export type SavedAnswer = { readonly message: number | null; readonly because: Reason | null; readonly told: { readonly bots: readonly number[]; readonly text: string } | null };

// With `isOnlyChecked`, the text could enter the room and doesn't.
export type Continuation = { readonly continues: number; readonly depth: number; readonly isOnlyChecked: boolean };

export type SentRestoredCall = { readonly kind: "called"; readonly delivery: number } | { readonly kind: "notInRoom" | "anotherCallOpen" | "calledAgain" };

// `asked` has the messages that the bot has to answer, as they were written.
export type Written = { readonly text: string; readonly asked: readonly string[] };

export type OpenTurn = TurnBeginning & { readonly delivery: number };

export type RoomQueue = {
  readonly sendRestored: (delivery: number, room: number, nowMilliseconds: number) => SentRestoredCall;
  readonly membersOf: (room: number) => readonly Member[];
  // `first` is for a thread that has no message yet: the room is then the one of its first message.
  readonly callsOf: (message: NewPost, first?: number | null) => RoomCalls;
  readonly turnOf: (session: number) => OpenTurn | null;
  readonly post: (message: NewPost, nowMilliseconds: number) => PostedMessage;
  readonly textFor: (delivery: number, room: number, mark: string) => Written;
  readonly settled: (before: Delivery, change: Change, room: number, nowMilliseconds: number) => Change;
  readonly follow: (before: Delivery, change: Change, room: number) => void;
  readonly undeliverableOf: (bot: number) => readonly { readonly delivery: number; readonly because: RoomClosing }[];
  readonly waitAgain: (delivery: number) => void;
  readonly sendAgain: (delivery: number, room: number) => Resent;
  readonly deliver: (room: number, bot: number) => NewCall;
  readonly pass: (delivery: number, nowMilliseconds: number) => void;
  readonly answer: (delivery: number, room: number, text: string, nowMilliseconds: number, later?: Continuation) => SavedAnswer;
};

export function createRoomQueue(database: DatabaseSync, rules: RoomRules, quotes: Pick<Quotes, "quoteOf">, images: Pick<MessageImages, "of" | "place">): RoomQueue {
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
  const insert = (sql: string, ...values: readonly SQLInputValue[]) => Number(database.prepare(sql).run(...values).lastInsertRowid);
  const write = (sql: string, ...values: readonly SQLInputValue[]) => void database.prepare(sql).run(...values);

  const membersOf = (room: number): readonly Member[] =>
    all("select bot.id, bot.name, bot.archived_ms from member join bot on bot.id = member.bot where member.room = ? order by member.position", room).map((row) => ({ bot: Number(row["id"]), name: String(row["name"]), ...(row["archived_ms"] !== null && { isArchived: true }) }));

  const waitingIn = (room: number, bot: number) => one("select id from delivery where room = ? and bot = ? and state = 'waiting'", room, bot)?.["id"];

  const firstCallWaiting = (room: number, bot: number) => one("select message.id from mention join message on message.id = mention.message where mention.bot = ? and mention.waits = 1 and message.room = ? order by message.id limit 1", bot, room)?.["id"];

  function deliver(room: number, bot: number): NewCall {
    const waiting = waitingIn(room, bot);
    if (waiting !== undefined) return { kind: "joinedWaitingCall", delivery: Number(waiting) };
    const message = firstCallWaiting(room, bot);
    if (message === undefined) throw new Error(`No call to the bot ${bot} waits in the room ${room}`);
    return { kind: "called", delivery: insert("insert into delivery (message, project, bot, room) select id, project, ?, room from message where id = ?", bot, message) };
  }

  const waitAgain = (delivery: number) => write("update mention set waits = 1 where carried_by = ?", delivery);

  const closingOf = (room: number): RoomClosing => (one("select 1 from room where id = ? and removed_ms is null", room) ? "leftRoom" : "roomRemoved");

  // While no bot wrote in a thread, the one that wrote its first message counts as the last.
  function lastWriterOf(room: number, first: number | null): LastWriter | null {
    const writer = (where: string, value: number) =>
      one(`select bot.id, bot.removed_ms, bot.archived_ms, member.bot as member from message join bot on bot.id = message.author_bot left join member on member.room = ? and member.bot = bot.id where ${where} order by message.id desc limit 1`, room, value);
    const began = first ?? one("select first_message from room where id = ?", room)?.["first_message"] ?? null;
    const row = (first === null ? writer("message.room = ?", room) : undefined) ?? (began === null ? undefined : writer("message.id = ?", Number(began)));
    if (!row) return null;
    const absence = row["removed_ms"] === null ? "left" : "removed";
    if (row["member"] === null) return { bot: Number(row["id"]), absence };
    return { bot: Number(row["id"]), absence: row["archived_ms"] === null ? null : "archived" };
  }

  const callsOf = ({ room, author, text, depth }: NewPost, first: number | null = null): RoomCalls => rules.callsOf({ author, text, depth, members: membersOf(room), lastWriter: lastWriterOf(room, first) });

  function post(given: NewPost, nowMilliseconds: number): PostedMessage {
    const { room, author, text, depth, quoted = null } = given;
    const calls = callsOf(given);
    const message = insert("insert into message (project, author, author_bot, text, created_ms, quoted, room, depth) select project, ?, ?, ?, ?, ?, id, ? from room where id = ?", author.kind, author.kind === "bot" ? author.bot : null, text, nowMilliseconds, quoted, depth, room);
    calls.mentions.forEach(({ bot, kind }, position) => {
      write("insert into mention (message, bot, position, kind, waits) values (?, ?, ?, ?, ?)", message, bot, position, kind, Number(kind === "call"));
      if (kind === "call") deliver(room, bot);
    });
    return { message, ...calls };
  }

  function firstFor(message: number, delivery: number, bot: number, session: number): FirstMessage {
    const row = one("select message.author, message.text, message.quoted, bot.name from message left join bot on bot.id = message.author_bot where message.id = ?", message);
    const known = one(
      `select 1 from delivery as now join delivery as earlier on earlier.room = now.room and earlier.bot = now.bot and earlier.session = now.session join mark on mark.delivery = earlier.id
        where now.id = ? and mark.has_first_message = 1 and mark.arrived_ms is not null limit 1`,
      delivery,
    );
    // Of a message that the bot knows, only the number of its images goes, so its copies stay as the bot left them.
    const placed = known ? images.of(message).map((): SentImage => ({ path: null, because: "notSeen" })) : images.place(message, bot, session);
    return { from: String(row?.["name"] ?? row?.["author"]), text: String(row?.["text"]), quote: row?.["quoted"] === null ? null : quotes.quoteOf(message), images: placed, isKnown: known !== undefined };
  }

  function answer(delivery: number, room: number, text: string, nowMilliseconds: number, later?: Continuation): SavedAnswer {
    const row = one(`select delivery.bot, delivery.answer_depth, bot.name as bot_name, ${shownRoomName} as room_name, member.bot as member from delivery join bot on bot.id = delivery.bot join room on room.id = delivery.room left join member on member.room = delivery.room and member.bot = delivery.bot where delivery.id = ?`, delivery);
    if (!row || row["member"] === null) return { message: null, because: { kind: closingOf(room), detail: null }, told: null };
    const [bot, depth] = [Number(row["bot"]), later?.depth ?? Number(row["answer_depth"])];
    const given = rules.answerOf(text);
    if (given.kind === "posted") return { message: later?.isOnlyChecked ? null : post({ room, author: { kind: "bot", bot }, text: given.text, depth, quoted: later?.continues ?? null }, nowMilliseconds).message, because: null, told: null };
    if (given.because.kind !== "answerRefused") return { message: null, because: given.because, told: null };
    const notice = rules.refusedAnswerText({ bot: String(row["bot_name"]), room: String(row["room_name"]), problem: given.because.detail ?? "" });
    post({ room, author: { kind: "app" }, text: notice, depth }, nowMilliseconds);
    const callers = all("select distinct bot.id from mention join message on message.id = mention.message join bot on bot.id = message.author_bot where mention.carried_by = ? and mention.waits = 0 and bot.removed_ms is null and bot.removing_ms is null and bot.archived_ms is null order by bot.id", delivery);
    return { message: null, because: given.because, told: { bots: callers.map(({ id }) => Number(id)), text: notice } };
  }

  function turnOf(session: number): OpenTurn | null {
    const row = one("select delivery.id, message.author, message.run, message.depth, delivery.answer_depth from delivery join message on message.id = delivery.message where delivery.session = ? and delivery.state in ('sending', 'arrived', 'unconfirmed')", session);
    if (!row) return null;
    return { delivery: Number(row["id"]), author: row["author"] as Author["kind"], isOfRun: row["run"] !== null, depth: Number(row["depth"]), answerDepth: row["answer_depth"] === null ? null : Number(row["answer_depth"]) };
  }

  return {
    membersOf,
    turnOf,
    deliver,
    callsOf,
    post,
    answer,

    pass: (delivery, nowMilliseconds) => {
      const row = one("select bot, room, state from delivery where id = ?", delivery);
      if (row?.["state"] === "waiting") write("update mention set passed_ms = ? where passed_ms is null and bot = ? and waits = 1 and message in (select id from message where room = ?)", nowMilliseconds, Number(row["bot"]), Number(row["room"]));
      if (row?.["state"] !== "waiting") write("update mention set passed_ms = ? where passed_ms is null and carried_by = ? and waits = 0", nowMilliseconds, delivery);
      write("update room set last_pass_ms = ? where id = ?", nowMilliseconds, Number(row?.["room"]));
    },

    textFor: (delivery, room, mark) => {
      const row = one(`select delivery.bot, delivery.session, bot.name as reader, ${shownRoomName} as room, room.first_message, member.seen, member.joined_after from delivery join bot on bot.id = delivery.bot join room on room.id = delivery.room join member on member.room = delivery.room and member.bot = delivery.bot where delivery.id = ?`, delivery);
      if (!row) throw new Error(`The delivery ${delivery} is for a bot that isn't in its room`);
      const [bot, seen, session] = [Number(row["bot"]), Number(row["seen"]), Number(row["session"])];
      const messages = all(
        `select message.id, message.author, message.author_bot, message.depth, message.text, message.quoted, bot.name, mention.waits,
          exists (select 1 from delivery as earlier where earlier.room = ?2 and earlier.bot = ?1 and earlier.id <> ?4 and earlier.session is not null and earlier.read_to >= message.id) as was_sent
          from message left join bot on bot.id = message.author_bot left join mention on mention.message = message.id and mention.bot = ?1
          where message.room = ?2 and (message.id > ?3 or mention.waits = 1) order by message.id`,
        bot, room, seen, delivery,
      ).map((message) => ({
        id: Number(message["id"]),
        from: String(message["name"] ?? message["author"]),
        isOwn: message["author_bot"] === bot,
        callsReader: message["waits"] === 1,
        mayBeRepeated: message["was_sent"] === 1,
        depth: Number(message["depth"]),
        text: String(message["text"]),
        quote: message["quoted"] === null ? null : quotes.quoteOf(Number(message["id"])),
        images: message["author"] === "user" ? images.place(Number(message["id"]), bot, session) : [],
      }));
      const members = all("select bot.name, bot.description from member join bot on bot.id = member.bot where member.room = ? and bot.archived_ms is null order by member.position", room).map((member) => ({ name: String(member["name"]), description: String(member["description"]) }));
      const written = rules.roomTextOf({ mark, room: String(row["room"]), reader: String(row["reader"]), members, messages, hasJustJoined: seen < Number(row["joined_after"]), seen, first: row["first_message"] === null ? null : firstFor(Number(row["first_message"]), delivery, bot, session) });
      if (!written) throw new Error(`The delivery ${delivery} has no message for its bot`);
      if (written.hasFirstMessage) write("update mark set has_first_message = 1 where text = ?", mark);
      written.calls.forEach((message) => write("update mention set waits = 0, carried_by = ? where message = ? and bot = ?", delivery, message, bot));
      write("update delivery set message = ?, read_from = ?, read_to = ?, answer_depth = ? where id = ?", Math.min(...written.calls), seen, written.readTo, written.answerDepth, delivery);
      if (firstCallWaiting(room, bot) !== undefined) deliver(room, bot);
      return { text: written.text, asked: messages.filter(({ id }) => written.calls.includes(id)).map(({ text }) => text) };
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
      all("select delivery.id, delivery.room, member.bot as member from delivery left join member on member.room = delivery.room and member.bot = delivery.bot where delivery.bot = ? and delivery.state = 'waiting' and delivery.room is not null", bot)
        .filter((row) => row["member"] === null || firstCallWaiting(Number(row["room"]), bot) === undefined)
        .map((row) => ({ delivery: Number(row["id"]), because: row["member"] === null ? closingOf(Number(row["room"])) : "notInRoom" })),

    follow: (before, { delivery, arrivedLate }, room) => {
      const row = one("select bot, read_from, read_to from delivery where id = ?", delivery.id);
      const bot = Number(row?.["bot"]);
      const isTakenBack = before.state === "waiting" && delivery.state === "cancelled";
      if (isTakenBack) write(`update mention set waits = 0, ${keepingFailed("?1")} where bot = ?2 and waits = 1 and message in (select id from message where room = ?3)`, delivery.id, bot, room);
      const isRefused = before.state === "sending" && (delivery.state === "waiting" || delivery.reason?.kind === "joinedCall");
      if (isRefused) waitAgain(delivery.id);
      const hasArrived = arrivedLate || delivery.state === "arrived";
      if (hasArrived) write("update member set seen = max(seen, ?) where room = ? and bot = ?", Number(row?.["read_to"]), room, bot);
      const isLost = before.state === "arrived" && delivery.state === "unconfirmed";
      if (isLost) write("update member set seen = ? where room = ? and bot = ? and seen = ?", Number(row?.["read_from"]), room, bot, Number(row?.["read_to"]));
    },

    waitAgain,

    sendRestored: (delivery, room, nowMilliseconds) => {
      const row = one("select delivery.bot, delivery.message from delivery join room on room.id = delivery.room join member on member.room = delivery.room and member.bot = delivery.bot where delivery.id = ? and room.removed_ms is null", delivery);
      if (!row) return { kind: "notInRoom" };
      const [bot, message] = [Number(row["bot"]), Number(row["message"])];
      if (one("select 1 from delivery where room = ? and bot = ? and ended_ms is null", room, bot)) return { kind: "anotherCallOpen" };
      write(
        `update mention set waits = 1, made_ms = ?1, passed_ms = null where waits = 0 and kind = 'call' and bot = ?2
          and (carried_by = ?3 or (message = ?4 and exists (select 1 from delivery where delivery.id = mention.carried_by and delivery.state in ('failed', 'interrupted'))))`,
        nowMilliseconds, bot, delivery, message,
      );
      if (firstCallWaiting(room, bot) === undefined) return { kind: "calledAgain" };
      return { kind: "called", delivery: deliver(room, bot).delivery };
    },

    sendAgain: (delivery, room) => {
      const row = one("select delivery.bot from delivery join member on member.room = delivery.room and member.bot = delivery.bot where delivery.id = ?", delivery);
      if (!row) return { kind: "notMember" };
      waitAgain(delivery);
      return deliver(room, Number(row["bot"]));
    },
  };
}
