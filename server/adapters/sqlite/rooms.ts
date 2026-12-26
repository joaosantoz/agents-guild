import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { isDeepStrictEqual as isDeepEqual } from "node:util";
import type { ImagesRefusal, NewImages } from "../../core/ports/images.ts";
import type { DeliveryState } from "../../core/ports/deliveries.ts";
import { isValidRoomName, normalName } from "../../core/ports/names.ts";
import type { CalledBots, MemberOfRoom, NewUserMessage, RoomRules, RoomStore, SavedThreadMessage, SavedUserMessage } from "../../core/ports/rooms.ts";
import type { Deliveries } from "./deliveries.ts";
import { deleteImagesOf } from "./image-owners.ts";
import { inTransaction } from "./rows.ts";
import { nameOfThread, withThreads } from "./threads.ts";

const sameTextMilliseconds = 60 * 60 * 1000;

// `first` is the message that begins the thread. Before the first message in it, `thread` is null.
type Place = { readonly room: number; readonly thread: number | null; readonly first: number | null };

const postOf = (room: number, text: string, quoted: number | null = null) => ({ room, author: { kind: "user" }, text, depth: 0, quoted }) as const;

export function createRooms(database: DatabaseSync, { changeAll, releasePairsOf, rooms: queue, userCalls, quotes, images }: Deliveries, rules: RoomRules): RoomStore {
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const exists = (sql: string, ...values: readonly SQLInputValue[]) => one(sql, ...values) !== undefined;
  const write = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).run(...values);
  const roomOf = (id: number) => one("select id, project from room where id = ? and removed_ms is null and parent is null", id);
  const isNameTaken = (project: number, name: string, except: number) => exists("select 1 from room where project = ? and name = ? and id <> ? and removed_ms is null", project, name, except);
  const isArchived = (bot: number) => exists("select 1 from bot where id = ? and archived_ms is not null", bot);
  const isBotOf = (project: number, bot: number) => exists("select 1 from bot where id = ? and project = ? and removed_ms is null and removing_ms is null", bot, project);

  function calledBy({ room, thread, first }: Place, text: string): CalledBots {
    const { mentions, absent, archived } = queue.callsOf(postOf(thread ?? room, text), thread === null ? first : null);
    return {
      bots: mentions.filter(({ kind }) => kind === "call").map(({ bot }) => bot),
      absent: absent && { name: String(one("select name from bot where id = ?", absent.bot)?.["name"]), because: absent.because },
      ...(archived?.length && { archived: archived.map((bot) => String(one("select name from bot where id = ?", bot)?.["name"])) }),
    };
  }

  function savedWith(request: string, place: Pick<Place, "room" | "first">, text: string, quoted: number | null, given: readonly string[] = []): Extract<SavedUserMessage, { readonly kind: "saved" | "requestReused" }> | null {
    const saved = one("select message.id, message.room, message.text, message.quoted, room.first_message from message left join room on room.id = message.room where request = ?", request);
    if (!saved) return null;
    const isHere = place.first === null ? saved["room"] === place.room : saved["first_message"] === place.first;
    if (!isHere || saved["text"] !== text || saved["quoted"] !== quoted || !isDeepEqual(images.of(Number(saved["id"])), given)) return { kind: "requestReused" };
    const message = Number(saved["id"]);
    return { kind: "saved", message, bots: database.prepare("select bot from mention where message = ? and kind = 'call' order by position").all(message).map(({ bot }) => Number(bot)) };
  }

  function join(room: number, bot: number): void {
    write(
      `insert into member (room, project, bot, position, joined_after, seen)
        select id, project, ?1, (select coalesce(max(position), 0) + 1 from member where room = ?2), (select coalesce(max(id), 0) from message where room = ?2), 0 from room where id = ?2`,
      bot, room,
    );
  }

  const placeOfRoom = (room: number): Place | null => (roomOf(room) ? { room, thread: null, first: null } : null);

  function placeOfThread(first: number): Place | null {
    const row = one("select room.id, thread.id as thread from message join room on room.id = message.room left join room as thread on thread.first_message = message.id where message.id = ? and room.removed_ms is null and room.parent is null", first);
    return row ? { room: Number(row["id"]), thread: row["thread"] === null ? null : Number(row["thread"]), first } : null;
  }

  function openThread(room: number, first: number, nowMilliseconds: number): number {
    const thread = Number(write("insert into room (project, name, created_ms, parent, first_message) select project, ?, ?, id, ? from room where id = ?", nameOfThread(first), nowMilliseconds, first, room).lastInsertRowid);
    write("insert into member (room, project, bot, position, joined_after, seen) select ?, project, bot, position, 0, 0 from member where room = ?", thread, room);
    return thread;
  }

  // A called bot whose agent can't open images receives only the text, while another one of them sees the images.
  function refusalOfImages({ images: given = [], files = [], seenBy = [], filesSeenBy = [], limitsOfAgents = {} }: NewImages, called: readonly number[]): ImagesRefusal | null {
    const ofFiles = images.filesRefusalOf(called, { files, filesSeenBy });
    if (ofFiles) return ofFiles;
    const isFile = files.length === given.length ? ({ isFile: true } as const) : {};
    const blind = images.blind(called, seenBy);
    if (blind.length && blind.length === called.length) return { kind: "imagesNotSeen", because: "agent", ...isFile, bots: blind };
    const waiting = images.waitingForRule(called, seenBy);
    return waiting.length ? { kind: "imagesNotSeen", because: "offAndOn", ...isFile, bots: waiting } : (images.refusalOf(given, files) ?? images.beyondLimits(called, given, limitsOfAgents));
  }

  function saveIn(place: Place, { text, request, expected, quoted = null, images: given = [], ...rest }: Omit<NewUserMessage, "room">, nowMilliseconds: number): Exclude<SavedUserMessage, { readonly kind: "roomNotFound" }> {
    const { room, thread, first } = place;
    const placeOfQuotes = first === null ? room : thread;
    const isQuotable = quoted === null || quoted === first || (placeOfQuotes !== null && quotes.isOfRoom(quoted, placeOfQuotes));
    if (!isQuotable) return { kind: "quoteNotFound" };
    const calls = calledBy(place, text);
    const isAsExpected = calls.bots.every((bot) => expected.includes(bot)) && expected.every((bot) => calls.bots.includes(bot));
    if (!isAsExpected) return { kind: "callsChanged", calls };
    const refusal = given.length ? refusalOfImages({ images: given, ...rest }, calls.bots) : null;
    if (refusal) return refusal;
    const id = first === null ? room : (thread ?? openThread(room, first, nowMilliseconds));
    const { message } = queue.post(postOf(id, text, quoted), nowMilliseconds);
    images.save(message, given);
    write("update message set request = ? where id = ?", request, message);
    calls.bots.forEach((bot) => releasePairsOf(bot, nowMilliseconds));
    userCalls.close("room", id, nowMilliseconds);
    if (first !== null) userCalls.close("first", first, nowMilliseconds);
    return { kind: "saved", message, bots: calls.bots };
  }

  const botIn = (session: number) => one("select bot from session where id = ? and ended_ms is null", session)?.["bot"];

  const membersWithState = (room: number): readonly MemberOfRoom[] =>
    database
      .prepare("select bot.id, bot.name, bot.is_on from member join bot on bot.id = member.bot where member.room = ? and bot.archived_ms is null order by member.position")
      .all(room)
      .map((row) => ({ bot: Number(row["id"]), name: String(row["name"]), isOn: row["is_on"] === 1 }));

  // A delivery in doubt may not be in the conversation, so what the bot writes then goes to the room.
  function threadOfTurn(delivery: number, room: number): number | null {
    const row = one("select room.id from delivery join room on room.id = delivery.room where delivery.id = ? and delivery.state in ('sending', 'arrived') and room.parent = ?", delivery, room);
    return row ? Number(row["id"]) : null;
  }

  // It looks in the room and in all its threads. Only the messages of the last hour are read, so a long room costs the same.
  function sameTextIn(room: number, bot: number, text: string, nowMilliseconds: number) {
    const since = nowMilliseconds - sameTextMilliseconds;
    const old = one("select id from message where room = ? and created_ms <= ? order by id desc limit 1", room, since)?.["id"] ?? 0;
    return one(`select id, room, created_ms from message where room in ${withThreads("?1")} and id > ?2 and created_ms > ?3 and author_bot = ?4 and text = ?5 order by id desc limit 1`, room, old, since, bot, text);
  }

  return {
    rooms: (project) =>
      database.prepare("select id, name from room where project = ? and removed_ms is null and parent is null order by id").all(project).map((row) => ({ id: Number(row["id"]), project, name: String(row["name"]), members: queue.membersOf(Number(row["id"])) })),

    createRoom: ({ project, name: givenName, members }, nowMilliseconds) =>
      inTransaction(database, () => {
        const name = normalName(givenName);
        if (!exists("select 1 from project where id = ?", project)) return { kind: "projectNotFound" };
        if (!isValidRoomName(name)) return { kind: "invalidName" };
        if (isNameTaken(project, name, 0)) return { kind: "nameTaken" };
        if (!members.every((bot) => isBotOf(project, bot))) return { kind: "botNotFound" };
        if (members.some(isArchived)) return { kind: "botArchived" };
        const id = Number(write("insert into room (project, name, created_ms) values (?, ?, ?)", project, name, nowMilliseconds).lastInsertRowid);
        new Set(members).forEach((bot) => join(id, bot));
        return { kind: "created", id };
      }),

    renameRoom: (id, givenName) =>
      inTransaction(database, () => {
        const name = normalName(givenName);
        const room = roomOf(id);
        if (!room) return "notFound";
        if (!isValidRoomName(name)) return "invalidName";
        if (isNameTaken(Number(room["project"]), name, id)) return "nameTaken";
        write("update room set name = ? where id = ?", name, id);
        return "renamed";
      }),

    removeRoom: (id, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!roomOf(id)) return "notFound";
        changeAll(`delivery.room in ${withThreads("?1")} and delivery.state = 'waiting'`, id, rules.closed("roomRemoved"), nowMilliseconds);
        write(`delete from member where room in ${withThreads("?1")}`, id);
        userCalls.close("removedRoom", id, nowMilliseconds);
        write("update room set removed_ms = ?1 where id = ?2 or parent = ?2", nowMilliseconds, id);
        deleteImagesOf(database, { room: id }, nowMilliseconds);
        return "removed";
      }),

    addMember: (id, bot) =>
      inTransaction(database, () => {
        const room = roomOf(id);
        if (!room) return "roomNotFound";
        if (!isBotOf(Number(room["project"]), bot)) return "botNotFound";
        if (isArchived(bot)) return "botArchived";
        if (exists("select 1 from member where room = ? and bot = ?", id, bot)) return "alreadyMember";
        join(id, bot);
        write(
          `insert into member (room, project, bot, position, joined_after, seen)
            select room.id, room.project, ?1, member.position, (select max(id) from message where message.room = room.id), 0 from room join member on member.room = ?2 and member.bot = ?1 where room.parent = ?2`,
          bot, id,
        );
        return "added";
      }),

    removeMember: (room, bot, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!roomOf(room) || !write("delete from member where room = ? and bot = ?", room, bot).changes) return "notFound";
        write("delete from member where bot = ? and room in (select id from room where parent = ?)", bot, room);
        const waiting = database.prepare(`select id from delivery where bot = ?2 and state = 'waiting' and room in ${withThreads("?1")}`).all(room, bot);
        waiting.forEach(({ id }) => changeAll("delivery.id = ?", Number(id), rules.closed("leftRoom"), nowMilliseconds));
        return "removed";
      }),

    callsIn: (room, text) => {
      const place = placeOfRoom(room);
      return place && calledBy(place, text);
    },

    callsInThread: (first, text) => {
      const place = placeOfThread(first);
      return place && calledBy(place, text);
    },

    saveMessage: ({ room, ...message }, nowMilliseconds) =>
      inTransaction(database, () => {
        const earlier = savedWith(message.request, { room, first: null }, message.text, message.quoted ?? null, message.images);
        if (earlier) return earlier;
        const place = placeOfRoom(room);
        return place ? saveIn(place, message, nowMilliseconds) : { kind: "roomNotFound" };
      }),

    saveInThread: ({ first, ...message }, nowMilliseconds): SavedThreadMessage =>
      inTransaction(database, () => {
        const earlier = savedWith(message.request, { room: 0, first }, message.text, message.quoted ?? null, message.images);
        if (earlier) return earlier;
        const place = placeOfThread(first);
        return place ? saveIn(place, message, nowMilliseconds) : { kind: "messageNotFound" };
      }),

    roomsOf: (session) => {
      const bot = botIn(session);
      if (bot === undefined) return null;
      return database.prepare("select room.id, room.name from member join room on room.id = member.room where member.bot = ? and room.parent is null order by room.id").all(bot).map((room) => ({ name: String(room["name"]), members: membersWithState(Number(room["id"])) }));
    },

    writeAsBot: ({ session, room: givenName, text, after, inRoom = false }, nowMilliseconds) =>
      inTransaction(database, () => {
        const bot = Number(botIn(session) ?? 0);
        if (!bot) return { kind: "sessionEnded" };
        const own = one("select room.id from member join room on room.id = member.room where member.bot = ? and room.name = ? and room.parent is null", bot, normalName(givenName));
        if (!own) return { kind: "notMember" };
        const room = Number(own["id"]);
        const same = sameTextIn(room, bot, text, nowMilliseconds);
        if (same && same["id"] !== after) return { kind: "alreadyThere", message: Number(same["id"]), createdAtMilliseconds: Number(same["created_ms"]), isInThread: same["room"] !== room };
        const turn = queue.turnOf(session);
        const thread = turn && !inRoom ? threadOfTurn(turn.delivery, room) : null;
        const { message, mentions, archived = [] } = queue.post({ room: thread ?? room, author: { kind: "bot", bot }, text, depth: rules.depthInTurn(turn) }, nowMilliseconds);
        const callsUser = userCalls.save(bot, text, { message, turn: turn?.delivery ?? null }, nowMilliseconds);
        return { kind: "saved", message, members: membersWithState(room), mentions, callsUser, isTurnKnown: rules.isChainKnown(turn), isInThread: thread !== null, archived: archived.map((other) => String(one("select name from bot where id = ?", other)?.["name"])) };
      }),

    callAgain: (delivery, nowMilliseconds) =>
      inTransaction(database, () => {
        const row = one("select delivery.*, member.bot as member from delivery left join member on member.room = delivery.room and member.bot = delivery.bot where delivery.id = ? and delivery.room is not null", delivery);
        if (!row) return { kind: "notFound" };
        if (row["member"] === null) return { kind: "notMember" };
        if (isArchived(Number(row["bot"]))) return { kind: "botArchived" };
        const [room, bot] = [Number(row["room"]), Number(row["bot"])];
        const refusal = rules.refusalOfCallAgain({
          state: row["state"] as DeliveryState,
          hasCallsToBring: exists("select 1 from mention where carried_by = ? and waits = 0", delivery),
          hasOpenCall: exists("select 1 from delivery where room = ? and bot = ? and ended_ms is null", room, bot),
        });
        if (refusal) return { kind: refusal };
        write("update mention set made_ms = ?, passed_ms = null where carried_by = ? and waits = 0", nowMilliseconds, delivery);
        write("update delivery set inbox_done_ms = coalesce(inbox_done_ms, ?) where id = ?", nowMilliseconds, delivery);
        queue.waitAgain(delivery);
        return queue.deliver(room, bot);
      }),

    callOverLimit: (message, bot, nowMilliseconds) =>
      inTransaction(database, () => {
        const row = one("select mention.kind, message.room, member.bot as member from mention join message on message.id = mention.message left join member on member.room = message.room and member.bot = mention.bot where mention.message = ? and mention.bot = ?", message, bot);
        if (!row || row["kind"] === "name") return { kind: "notFound" };
        if (row["kind"] === "call") return { kind: "alreadyCalled" };
        if (row["member"] === null) return { kind: "notMember" };
        if (isArchived(bot)) return { kind: "botArchived" };
        write("update mention set kind = 'call', waits = 1, made_ms = ? where message = ? and bot = ?", nowMilliseconds, message, bot);
        return queue.deliver(Number(row["room"]), bot);
      }),
  };
}
