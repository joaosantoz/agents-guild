import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import type { DeliveryState } from "../../core/ports/deliveries.ts";
import { isValidRoomName, normalName } from "../../core/ports/names.ts";
import type { CalledBots, MemberOfRoom, RoomRules, RoomStore, SavedUserMessage } from "../../core/ports/rooms.ts";
import type { Deliveries } from "./deliveries.ts";
import { inTransaction } from "./rows.ts";

const sameTextMilliseconds = 60 * 60 * 1000;

const postOf = (room: number, text: string, quoted: number | null = null) => ({ room, author: { kind: "user" }, text, depth: 0, quoted }) as const;

export function createRooms(database: DatabaseSync, { changeAll, releasePairsOf, rooms: queue, userCalls, quotes }: Deliveries, rules: RoomRules): RoomStore {
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const exists = (sql: string, ...values: readonly SQLInputValue[]) => one(sql, ...values) !== undefined;
  const write = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).run(...values);
  const roomOf = (id: number) => one("select id, project from room where id = ? and removed_ms is null", id);
  const isNameTaken = (project: number, name: string, except: number) => exists("select 1 from room where project = ? and name = ? and id <> ? and removed_ms is null", project, name, except);
  const isBotOf = (project: number, bot: number) => exists("select 1 from bot where id = ? and project = ? and removed_ms is null and removing_ms is null", bot, project);

  function calledBy(room: number, text: string): CalledBots {
    const { mentions, absent } = queue.callsOf(postOf(room, text));
    return {
      bots: mentions.filter(({ kind }) => kind === "call").map(({ bot }) => bot),
      absent: absent && { name: String(one("select name from bot where id = ?", absent.bot)?.["name"]), because: absent.because },
    };
  }

  function savedWith(request: string, room: number, text: string, quoted: number | null): SavedUserMessage | null {
    const saved = one("select id, room, text, quoted from message where request = ?", request);
    if (!saved) return null;
    if (saved["room"] !== room || saved["text"] !== text || saved["quoted"] !== quoted) return { kind: "requestReused" };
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

  const botIn = (session: number) => one("select bot from session where id = ? and ended_ms is null", session)?.["bot"];

  const membersWithState = (room: number): readonly MemberOfRoom[] =>
    database
      .prepare("select bot.id, bot.name, bot.is_on from member join bot on bot.id = member.bot where member.room = ? order by member.position")
      .all(room)
      .map((row) => ({ bot: Number(row["id"]), name: String(row["name"]), isOn: row["is_on"] === 1 }));

  // Only the messages of the last hour are read, so a long room costs the same.
  function sameTextIn(room: number, bot: number, text: string, nowMilliseconds: number) {
    const since = nowMilliseconds - sameTextMilliseconds;
    const old = one("select id from message where room = ? and created_ms <= ? order by id desc limit 1", room, since)?.["id"] ?? 0;
    return one("select id, created_ms from message where room = ? and id > ? and author_bot = ? and text = ? order by id desc limit 1", room, old, bot, text);
  }

  return {
    rooms: (project) =>
      database.prepare("select id, name from room where project = ? and removed_ms is null order by id").all(project).map((row) => ({ id: Number(row["id"]), project, name: String(row["name"]), members: queue.membersOf(Number(row["id"])) })),

    createRoom: ({ project, name: givenName, members }, nowMilliseconds) =>
      inTransaction(database, () => {
        const name = normalName(givenName);
        if (!exists("select 1 from project where id = ?", project)) return { kind: "projectNotFound" };
        if (!isValidRoomName(name)) return { kind: "invalidName" };
        if (isNameTaken(project, name, 0)) return { kind: "nameTaken" };
        if (!members.every((bot) => isBotOf(project, bot))) return { kind: "botNotFound" };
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
        changeAll("delivery.room = ? and delivery.state = 'waiting'", id, rules.closed("roomRemoved"), nowMilliseconds);
        write("delete from member where room = ?", id);
        write("update room set removed_ms = ? where id = ?", nowMilliseconds, id);
        userCalls.close("room", id, nowMilliseconds);
        return "removed";
      }),

    addMember: (id, bot) =>
      inTransaction(database, () => {
        const room = roomOf(id);
        if (!room) return "roomNotFound";
        if (!isBotOf(Number(room["project"]), bot)) return "botNotFound";
        if (exists("select 1 from member where room = ? and bot = ?", id, bot)) return "alreadyMember";
        join(id, bot);
        return "added";
      }),

    removeMember: (room, bot, nowMilliseconds) =>
      inTransaction(database, () => {
        if (!write("delete from member where room = ? and bot = ?", room, bot).changes) return "notFound";
        const waiting = one("select id from delivery where room = ? and bot = ? and state = 'waiting'", room, bot);
        if (waiting) changeAll("delivery.id = ?", Number(waiting["id"]), rules.closed("leftRoom"), nowMilliseconds);
        return "removed";
      }),

    callsIn: (room, text) => (roomOf(room) ? calledBy(room, text) : null),

    saveMessage: ({ room, text, request, expected, quoted = null }, nowMilliseconds) =>
      inTransaction(database, () => {
        const earlier = savedWith(request, room, text, quoted);
        if (earlier) return earlier;
        if (!roomOf(room)) return { kind: "roomNotFound" };
        if (quoted !== null && !quotes.isOfRoom(quoted, room)) return { kind: "quoteNotFound" };
        const calls = calledBy(room, text);
        const isAsExpected = calls.bots.every((bot) => expected.includes(bot)) && expected.every((bot) => calls.bots.includes(bot));
        if (!isAsExpected) return { kind: "callsChanged", calls };
        const { message } = queue.post(postOf(room, text, quoted), nowMilliseconds);
        write("update message set request = ? where id = ?", request, message);
        calls.bots.forEach((bot) => releasePairsOf(bot, nowMilliseconds));
        userCalls.close("room", room, nowMilliseconds);
        return { kind: "saved", message, bots: calls.bots };
      }),

    roomsOf: (session) => {
      const bot = botIn(session);
      if (bot === undefined) return null;
      return database.prepare("select room.id, room.name from member join room on room.id = member.room where member.bot = ? order by room.id").all(bot).map((room) => ({ name: String(room["name"]), members: membersWithState(Number(room["id"])) }));
    },

    writeAsBot: ({ session, room: givenName, text, after }, nowMilliseconds) =>
      inTransaction(database, () => {
        const bot = Number(botIn(session) ?? 0);
        if (!bot) return { kind: "sessionEnded" };
        const own = one("select room.id from member join room on room.id = member.room where member.bot = ? and room.name = ?", bot, normalName(givenName));
        if (!own) return { kind: "notMember" };
        const room = Number(own["id"]);
        const same = sameTextIn(room, bot, text, nowMilliseconds);
        if (same && same["id"] !== after) return { kind: "alreadyThere", message: Number(same["id"]), createdAtMilliseconds: Number(same["created_ms"]) };
        const turn = queue.turnOf(session);
        const { message, mentions } = queue.post({ room, author: { kind: "bot", bot }, text, depth: rules.depthInTurn(turn) }, nowMilliseconds);
        const callsUser = userCalls.save(bot, text, { message, turn: turn?.delivery ?? null }, nowMilliseconds);
        return { kind: "saved", message, members: membersWithState(room), mentions, callsUser, isTurnKnown: rules.isChainKnown(turn) };
      }),

    callAgain: (delivery, nowMilliseconds) =>
      inTransaction(database, () => {
        const row = one("select delivery.*, member.bot as member from delivery left join member on member.room = delivery.room and member.bot = delivery.bot where delivery.id = ? and delivery.room is not null", delivery);
        if (!row) return { kind: "notFound" };
        if (row["member"] === null) return { kind: "notMember" };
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
        write("update mention set kind = 'call', waits = 1, made_ms = ? where message = ? and bot = ?", nowMilliseconds, message, bot);
        return queue.deliver(Number(row["room"]), bot);
      }),
  };
}
