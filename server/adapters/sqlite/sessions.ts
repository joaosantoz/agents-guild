import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { formatAddress, parseAddress } from "../../core/ports/address.ts";
import type { DeliveryRules } from "../../core/ports/deliveries.ts";
import { type BotStart, type BotStartRefusal, type BotStop, type KeptOff, startsByBot, startsOfBot, type StoppedBy } from "../../core/ports/bot-orders.ts";
import type { AppOffReason, BotSession, OffReason, SessionStore, ToldCommand } from "../../core/ports/sessions.ts";
import type { Session } from "../../core/ports/terminals.ts";
import type { Deliveries } from "./deliveries.ts";
import { saveInCrash } from "./crashes.ts";
import { inTransaction } from "./rows.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

export const startAndStopBots = "start and stop bots";
const offReasons: readonly AppOffReason[] = ["terminal closed", "opened too often"];
const afterLimit: AppOffReason = "not opened after a limit";
const afterChoice: AppOffReason = "conversation not opened";
const withoutChoice: AppOffReason = "conversation not chosen";
const savedAsClosed: readonly (AppOffReason | null)[] = [afterLimit, afterChoice, withoutChoice];
const numberOrNull = (value: SQLOutputValue | undefined) => (typeof value === "number" ? value : null);

export function offReasonOf(row: Row): OffReason | null {
  if (row["off_by"] !== null) return "stopped by a bot";
  if (row["off_reason"] === "terminal closed" && row["off_at_limit"] === 1) return afterLimit;
  if (row["off_reason"] === "terminal closed" && row["off_at_choice"] === 1) return afterChoice;
  if (row["off_reason"] === "terminal closed" && row["off_without_choice"] === 1) return withoutChoice;
  return offReasons.find((reason) => reason === row["off_reason"]) ?? null;
}

// A change of folder can lose the conversation, and the sessions from before it don't count then.
const isAfterLoss = "session.id > coalesce((select conversations_after from bot where bot.id = session.bot), 0)";

function terminalOf(row: Row): Session | null {
  const createdAtMilliseconds = numberOrNull(row["terminal_created_ms"]);
  if (createdAtMilliseconds === null) return null;
  const address = parseAddress(String(row["address"]));
  if (address === null) throw new Error(`The session ${String(row["id"])} has an address that isn't valid`);
  return { address, createdAtMilliseconds };
}

const leftOutTexts = { inInstructions: "in instructions", ownOption: "own option" } as const;

function commandOf(row: Row): ToldCommand | null {
  const [text, leftOut] = [row["command_text"], row["command_left_out"]];
  if (typeof text === "string") return { kind: "given", text };
  const kind = (["inInstructions", "ownOption"] as const).find((other) => leftOutTexts[other] === leftOut);
  return kind ? { kind } : null;
}

function sessionOf(row: Row): BotSession {
  const conversation = row["conversation"];
  const openedAtMilliseconds = Number(row["opened_ms"]);
  return { id: Number(row["id"]), openedAtMilliseconds, terminal: terminalOf(row), conversation: typeof conversation === "string" ? conversation : null, hasReceived: Number(row["conversation_ms"]) > openedAtMilliseconds, isChosen: row["is_chosen"] === 1, wasReady: row["was_ready"] === 1, usedAtMilliseconds: numberOrNull(row["used_ms"]), command: commandOf(row), readsImages: row["reads_images"] === 1 };
}

export function createSessionStore(database: DatabaseSync, { changeAll, tellOff }: Deliveries, rules: DeliveryRules): SessionStore {
  const one = (sql: string, ...values: readonly (string | number | null)[]) => database.prepare(sql).get(...values);
  const change = (sql: string, ...values: readonly (string | number | null)[]) => Number(database.prepare(sql).run(...values).changes);

  // This also takes away the stop of another bot, so that what the user or the app did last is what counts.
  function turnOff(bot: number, reason: AppOffReason | null, nowMilliseconds: number): void {
    const wasOn = one("select 1 from bot where id = ? and is_on = 1", bot) !== undefined;
    change("update bot set is_on = 0, off_by = null, off_reason = ?, off_at_limit = ?, off_at_choice = ?, off_without_choice = ? where id = ?", savedAsClosed.includes(reason) ? "terminal closed" : reason, Number(reason === afterLimit), Number(reason === afterChoice), Number(reason === withoutChoice), bot);
    if (reason && wasOn) tellOff(bot, { reason }, nowMilliseconds);
  }

  function stoppedByOf(order: SQLOutputValue | undefined): StoppedBy | null {
    const row = one("select bot_order.id, author, name, reason, bot_order.created_ms from bot_order join bot as other on other.id = bot_order.author where bot_order.id = ?", numberOrNull(order));
    return row ? { order: Number(row["id"]), bot: Number(row["author"]), name: String(row["name"]), reason: String(row["reason"]), atMilliseconds: Number(row["created_ms"]) } : null;
  }

  const authorOf = (session: number) =>
    one("select bot.id, bot.project, bot.name from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null and bot.is_on = 1 and bot.removing_ms is null and bot.removed_ms is null", session);

  const mayStartAndStop = (bot: number) => one("select 1 from permission where bot = ? and name = ?", bot, startAndStopBots) !== undefined;

  // The hour when one more start fits, or null when it fits now.
  function startsAgainAt(whose: "bot" | "author", id: number, { most, inMilliseconds }: typeof startsOfBot, nowMilliseconds: number): number | null {
    const oldest = one(`select created_ms from bot_order where ${whose} = ? and kind = 'start' order by id desc limit 1 offset ?`, id, most - 1);
    const until = oldest ? Number(oldest["created_ms"]) + inMilliseconds : 0;
    return until > nowMilliseconds ? until : null;
  }

  function offRefusal(row: Row, author: number): BotStartRefusal | null {
    const stoppedBy = stoppedByOf(row["off_by"]);
    if (stoppedBy) return stoppedBy.bot === author ? null : { kind: "offByAnother", name: stoppedBy.name };
    if (!one("select 1 from session where bot = ? and terminal_created_ms is not null limit 1", Number(row["id"]))) return { kind: "neverOn" };
    const reason = offReasonOf(row);
    if (reason === null || reason === "stopped by a bot") return { kind: "offByUser" };
    return reason === "opened too often" ? null : { kind: "offByApp", reason };
  }

  function startRefusal({ session, bot }: BotStart, nowMilliseconds: number): BotStartRefusal | null {
    const author = authorOf(session);
    if (!author) return { kind: "callerNotFound" };
    const caller = Number(author["id"]);
    if (!mayStartAndStop(caller)) return { kind: "mayNotStart" };
    const other = one("select * from bot where id = ? and project = ? and removed_ms is null", bot, Number(author["project"]));
    if (!other) return { kind: "notFound" };
    if (caller === bot) return { kind: "itself" };
    if (other["removing_ms"] !== null) return { kind: "beingRemoved" };
    if (other["archived_ms"] !== null) return { kind: "botArchived" };
    if (other["is_on"] === 1) return { kind: "alreadyOn" };
    const refusal = offRefusal(other, caller);
    if (refusal) return refusal;
    const ofBot = startsAgainAt("bot", bot, startsOfBot, nowMilliseconds);
    if (ofBot !== null) return { kind: "limitOfBot", untilMilliseconds: ofBot };
    const ofCaller = startsAgainAt("author", caller, startsByBot, nowMilliseconds);
    return ofCaller === null ? null : { kind: "limitOfCaller", untilMilliseconds: ofCaller };
  }

  function stopAsBot({ session, bot, reason }: BotStop, isChanging: () => boolean, nowMilliseconds: number): ReturnType<SessionStore["stopAsBot"]> {
    const author = authorOf(session);
    if (!author) return { kind: "callerNotFound" };
    if (!mayStartAndStop(Number(author["id"]))) return { kind: "mayNotStop" };
    const other = one("select is_on, removing_ms, archived_ms from bot where id = ? and project = ? and removed_ms is null", bot, Number(author["project"]));
    if (!other) return { kind: "notFound" };
    if (author["id"] === bot) return { kind: "itself" };
    if (other["removing_ms"] !== null) return { kind: "beingRemoved" };
    if (other["archived_ms"] !== null) return { kind: "botArchived" };
    if (other["is_on"] === 0) return { kind: "alreadyOff" };
    if (isChanging()) return { kind: "modelChanging" };
    const order = Number(database.prepare("insert into bot_order (bot, author, kind, reason, created_ms) values (?, ?, 'stop', ?, ?)").run(bot, Number(author["id"]), reason, nowMilliseconds).lastInsertRowid);
    turnOff(bot, null, nowMilliseconds);
    change("update bot set off_by = ? where id = ?", order, bot);
    tellOff(bot, { author: String(author["name"]) }, nowMilliseconds);
    return { kind: "stopped" };
  }

  // The page asks this often, so it is prepared once, at the first question. A send that was refused before it was typed loses its session.
  let usedSession: ReturnType<DatabaseSync["prepare"]> | null = null;
  const wasUsed = (bot: number): boolean => (usedSession ??= database.prepare(`select 1 from session where bot = ? and conversation is not null and ${isAfterLoss} and exists (select 1 from delivery where delivery.session = session.id) limit 1`)).get(bot) !== undefined;

  const begin: SessionStore["begin"] = (bot, conversation, nowMilliseconds, instructions, isChosen = false, { command, isNew, readsImages = false } = { command: null, isNew: false }) => {
    const changes = change("update bot set is_on = 1, off_reason = null, off_by = null where id = ? and removed_ms is null and removing_ms is null and archived_ms is null", bot);
    if (!changes) throw new Error(`The bot ${bot} can't open, because it is archived or being removed`);
    const session = Number(database.prepare("insert into session (bot, opened_ms, conversation, conversation_ms, is_chosen, instructions_hash, command_text, command_left_out, began, reads_images) values (?1, ?2, ?3, coalesce((select max(conversation_ms) from session where bot = ?1 and conversation = ?3), ?2), ?4, ?5, ?6, ?7, ?8, ?9)").run(bot, nowMilliseconds, conversation, Number(isChosen), instructions ?? null, command?.kind === "given" ? command.text : null, command && command.kind !== "given" ? leftOutTexts[command.kind] : null, isNew ? conversation : null, Number(readsImages)).lastInsertRowid);
    if (change("update model_change set opens = ? where bot = ? and state = 'opening'", session, bot)) change("update session set model_change = (select id from model_change where opens = ?1) where id = ?1", session);
    return session;
  };

  function keepOff(bot: number, order: number): KeptOff {
    const saved = one("select is_on, off_by, off_reason, removing_ms from bot where id = ? and removed_ms is null", bot);
    if (!saved) return "notFound";
    if (saved["removing_ms"] !== null) return "beingRemoved";
    if (saved["is_on"] === 1 || !one("select 1 from bot_order where id = ? and bot = ? and kind = 'stop'", order, bot)) return "changed";
    if (saved["off_by"] === null) return saved["off_reason"] === null ? "kept" : "changed";
    return change("update bot set off_by = null where id = ? and off_by = ?", bot, order) ? "kept" : "changed";
  }

  return {
    bots: () => database.prepare("select id from bot where removed_ms is null order by id").all().map(({ id }) => Number(id)),

    bot: (id) => {
      const row = one("select * from bot where id = ? and removed_ms is null", id);
      if (!row) return null;
      const session = one("select * from session where bot = ? and ended_ms is null", id);
      return {
        id,
        name: String(row["name"]),
        agent: String(row["agent"]),
        folder: String(row["folder"]),
        isOn: row["is_on"] === 1,
        offReason: offReasonOf(row),
        stoppedBy: row["off_by"] === null ? null : stoppedByOf(row["off_by"]),
        removingSinceMilliseconds: numberOrNull(row["removing_ms"]),
        archivedAtMilliseconds: numberOrNull(row["archived_ms"]),
        choice: typeof row["model"] === "string" && typeof row["effort"] === "string" ? { model: row["model"], effort: row["effort"] } : null,
        session: session ? sessionOf(session) : null,
      };
    },

    isOpen: (session) => one("select 1 from session where id = ? and ended_ms is null", session) !== undefined,

    // After a change of model closed or opened the last session, the bot can always open once more.
    openedSince: (bot, milliseconds) => one("select 1 from model_change where (select max(id) from session where bot = ?1) in (closes, opens)", bot) ? 0 : Number(one("select count(*) as count from session where bot = ? and opened_ms > ? and model_change is null", bot, milliseconds)?.["count"]),

    lastConversation: (bot) => {
      const conversation = one(`select conversation from session where bot = ? and conversation is not null and ${isAfterLoss} order by id desc limit 1`, bot)?.["conversation"];
      return typeof conversation === "string" ? conversation : null;
    },

    isChosen: (bot, conversation) => one("select 1 from session where bot = ? and conversation = ? and is_chosen = 1", bot, conversation) !== undefined,

    isBegun: (bot, conversation) => one("select 1 from session where bot = ? and began = ?", bot, conversation) !== undefined,

    wasUsed,

    wasReady: (bot, conversation) => one("select 1 from session where bot = ?1 and was_ready = 1 and (?2 is null or conversation = ?2)", bot, conversation ?? null) !== undefined,

    saveReady: (session) => void change("update session set was_ready = 1 where id = ? and was_ready = 0", session),

    isResumed: (session) =>
      one("select 1 from session as present where id = ? and (is_chosen = 1 or exists (select 1 from session as earlier where earlier.bot = present.bot and earlier.id < present.id and earlier.conversation = present.conversation))", session) !== undefined,

    ownerOf: (conversation) => numberOrNull(one("select bot from session join bot on bot.id = session.bot where conversation = ? and removed_ms is null order by session.id desc limit 1", conversation)?.["bot"]),

    begin: (...session) => inTransaction(database, () => begin(...session)),

    beginUnused: (bot, ...rest) => inTransaction(database, () => (wasUsed(bot) ? null : begin(bot, ...rest))),

    locate: (session, { address, createdAtMilliseconds }) => void change("update session set address = ?, terminal_created_ms = ? where id = ? and ended_ms is null", formatAddress(address), createdAtMilliseconds, session),

    end: (session, nowMilliseconds, offReason, isLost = false) =>
      inTransaction(database, () => {
        const bot = one("select bot from session where id = ?", session)?.["bot"];
        change("update session set ended_ms = ? where id = ? and ended_ms is null", nowMilliseconds, session);
        if (isLost) saveInCrash(database, session, nowMilliseconds);
        if (offReason && bot !== undefined) turnOff(Number(bot), offReason, nowMilliseconds);
      }),

    turnOff: (bot, reason, nowMilliseconds) => inTransaction(database, () => turnOff(bot, reason, nowMilliseconds)),

    startRefusal,

    beginAsBot: (start, conversation, nowMilliseconds, ...rest) =>
      inTransaction(database, () => {
        const refusal = startRefusal(start, nowMilliseconds);
        if (refusal) return refusal;
        change("insert into bot_order (bot, author, kind, created_ms) values (?1, (select bot from session where id = ?2), 'start', ?3)", start.bot, start.session, nowMilliseconds);
        return begin(start.bot, conversation, nowMilliseconds, ...rest);
      }),

    stopAsBot: (...stop) => inTransaction(database, () => stopAsBot(...stop)),

    keepOff: (bot, order) => inTransaction(database, () => keepOff(bot, order)),

    ordersOf: (bot, count) => {
      if (!one("select 1 from bot where id = ? and removed_ms is null", bot)) return null;
      return database
        .prepare("select bot_order.*, other.name from bot_order join bot as other on other.id = bot_order.author where bot_order.bot = ? order by bot_order.id desc limit ?")
        .all(bot, count)
        .map((row) => ({ id: Number(row["id"]), kind: row["kind"] === "start" ? "start" : "stop", author: { bot: Number(row["author"]), name: String(row["name"]) }, reason: typeof row["reason"] === "string" ? row["reason"] : null, atMilliseconds: Number(row["created_ms"]) }));
    },

    saveBox: ({ address, createdAtMilliseconds }, held) => void change("update session set held = ? where address = ? and terminal_created_ms = ? and ended_ms is null and (held is null or held = 'typed text')", held, formatAddress(address), createdAtMilliseconds),

    startRemoval: (bot, nowMilliseconds) => void change("update bot set is_on = 0, off_reason = null, off_by = null, removing_ms = ? where id = ? and removed_ms is null and removing_ms is null", nowMilliseconds, bot),

    saveKeys: ({ address, createdAtMilliseconds }, nowMilliseconds) => void change("update session set used_ms = ? where address = ? and terminal_created_ms = ? and ended_ms is null", nowMilliseconds, formatAddress(address), createdAtMilliseconds),

    closedAtLimit: (bot) => {
      const row = one(
        `select limit_closes, (select count(*) from session where session.bot = ?1 and session.id > limit_closes) as opened from (
          select limit_closes from delivery where bot = ?1 and ended_ms is null and limit_closing = 'closing' and session = limit_closes
          union all select limit_closes from later_limit where bot = ?1 and limit_closing = 'closing' and session = limit_closes
        ) order by limit_closes desc limit 1`,
        bot,
      );
      return row ? { session: Number(row["limit_closes"]), openedAfter: Number(row["opened"]) } : null;
    },

    isSending: (bot) => one("select 1 from delivery where bot = ? and state = 'sending'", bot) !== undefined,

    doubtSending: (bot, nowMilliseconds) => void inTransaction(database, () => changeAll("delivery.bot = ? and delivery.state = 'sending'", bot, rules.sendDoubted, nowMilliseconds)),

    saveConversation: (session, conversation, arrivedAtMilliseconds) =>
      inTransaction(database, () => {
        const isOfAnother = one("select 1 from session join bot on bot.id = session.bot where conversation = ? and removed_ms is null and bot <> (select bot from session where id = ?)", conversation, session) !== undefined;
        if (isOfAnother) return "ofAnotherBot";
        const before = one("select conversation from session where id = ?", session)?.["conversation"];
        if (!change("update session set conversation = ?1, conversation_ms = ?2 where id = ?3 and ended_ms is null and coalesce(conversation_ms, opened_ms) < ?2", conversation, arrivedAtMilliseconds, session)) return "older";
        // The message that was just found carried the text into this conversation, and not into the one from before.
        if (before !== conversation) change("update mark set command_in = ?1 where command_in is not null and text in (select mark from delivery where session = ?2 and ended_ms is null)", conversation, session);
        if (before !== conversation) change("update mark set notes = null, instructions_hash = null, has_first_message = null where delivery in (select id from delivery where session = ?1) and text not in (select mark from delivery where session = ?1 and ended_ms is null and mark is not null)", session);
        return "saved";
      }),
  };
}
