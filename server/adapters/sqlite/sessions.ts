import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { formatAddress, parseAddress } from "../../core/ports/address.ts";
import type { DeliveryRules } from "../../core/ports/deliveries.ts";
import type { BotSession, OffReason, SessionStore, ToldCommand } from "../../core/ports/sessions.ts";
import type { Session } from "../../core/ports/terminals.ts";
import type { Deliveries } from "./deliveries.ts";
import { inTransaction } from "./rows.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

const offReasons: readonly OffReason[] = ["terminal closed", "opened too often"];
const afterLimit: OffReason = "not opened after a limit";
const afterChoice: OffReason = "conversation not opened";
const withoutChoice: OffReason = "conversation not chosen";
const savedAsClosed: readonly (OffReason | null)[] = [afterLimit, afterChoice, withoutChoice];
const numberOrNull = (value: SQLOutputValue | undefined) => (typeof value === "number" ? value : null);

export function offReasonOf(row: Row): OffReason | null {
  if (row["off_reason"] === "terminal closed" && row["off_at_limit"] === 1) return afterLimit;
  if (row["off_reason"] === "terminal closed" && row["off_at_choice"] === 1) return afterChoice;
  if (row["off_reason"] === "terminal closed" && row["off_without_choice"] === 1) return withoutChoice;
  return offReasons.find((reason) => reason === row["off_reason"]) ?? null;
}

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
  return { id: Number(row["id"]), openedAtMilliseconds, terminal: terminalOf(row), conversation: typeof conversation === "string" ? conversation : null, hasReceived: Number(row["conversation_ms"]) > openedAtMilliseconds, isChosen: row["is_chosen"] === 1, wasReady: row["was_ready"] === 1, usedAtMilliseconds: numberOrNull(row["used_ms"]), command: commandOf(row) };
}

export function createSessionStore(database: DatabaseSync, { changeAll, tellOff }: Deliveries, rules: DeliveryRules): SessionStore {
  const one = (sql: string, ...values: readonly (string | number | null)[]) => database.prepare(sql).get(...values);
  const change = (sql: string, ...values: readonly (string | number | null)[]) => Number(database.prepare(sql).run(...values).changes);

  function turnOff(bot: number, reason: OffReason | null, nowMilliseconds: number): void {
    const wasOn = one("select 1 from bot where id = ? and is_on = 1", bot) !== undefined;
    change("update bot set is_on = 0, off_reason = ?, off_at_limit = ?, off_at_choice = ?, off_without_choice = ? where id = ?", savedAsClosed.includes(reason) ? "terminal closed" : reason, Number(reason === afterLimit), Number(reason === afterChoice), Number(reason === withoutChoice), bot);
    if (reason && wasOn) tellOff(bot, reason, nowMilliseconds);
  }

  const used = new Set<number>();
  const deliveryInConversation = "select 1 from delivery join session on session.id = delivery.session where delivery.bot = ? and session.conversation is not null and delivery.state";
  const isGone = database.prepare(`${deliveryInConversation} <> 'sending' limit 1`);
  const isGoing = database.prepare(`${deliveryInConversation} = 'sending' limit 1`);

  // Only a send that was refused is undone, so any other answer is known for good.
  function wasUsed(bot: number): boolean {
    if (used.has(bot)) return true;
    if (isGone.get(bot) === undefined) return isGoing.get(bot) !== undefined;
    used.add(bot);
    return true;
  }

  const begin: SessionStore["begin"] = (bot, conversation, nowMilliseconds, instructions, isChosen = false, { command, isNew } = { command: null, isNew: false }) => {
    const changes = change("update bot set is_on = 1, off_reason = null where id = ? and removed_ms is null and removing_ms is null", bot);
    if (!changes) throw new Error(`The bot ${bot} can't open, because it is being removed`);
    const session = Number(database.prepare("insert into session (bot, opened_ms, conversation, conversation_ms, is_chosen, instructions_hash, command_text, command_left_out, began) values (?1, ?2, ?3, coalesce((select max(conversation_ms) from session where bot = ?1 and conversation = ?3), ?2), ?4, ?5, ?6, ?7, ?8)").run(bot, nowMilliseconds, conversation, Number(isChosen), instructions ?? null, command?.kind === "given" ? command.text : null, command && command.kind !== "given" ? leftOutTexts[command.kind] : null, isNew ? conversation : null).lastInsertRowid);
    if (change("update model_change set opens = ? where bot = ? and state = 'opening'", session, bot)) change("update session set model_change = (select id from model_change where opens = ?1) where id = ?1", session);
    return session;
  };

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
        removingSinceMilliseconds: numberOrNull(row["removing_ms"]),
        choice: typeof row["model"] === "string" && typeof row["effort"] === "string" ? { model: row["model"], effort: row["effort"] } : null,
        session: session ? sessionOf(session) : null,
      };
    },

    isOpen: (session) => one("select 1 from session where id = ? and ended_ms is null", session) !== undefined,

    // After a change of model closed or opened the last session, the bot can always open once more.
    openedSince: (bot, milliseconds) => one("select 1 from model_change where (select max(id) from session where bot = ?1) in (closes, opens)", bot) ? 0 : Number(one("select count(*) as count from session where bot = ? and opened_ms > ? and model_change is null", bot, milliseconds)?.["count"]),

    lastConversation: (bot) => {
      const conversation = one("select conversation from session where bot = ? and conversation is not null order by id desc limit 1", bot)?.["conversation"];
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

    end: (session, nowMilliseconds, offReason) =>
      inTransaction(database, () => {
        const bot = one("select bot from session where id = ?", session)?.["bot"];
        change("update session set ended_ms = ? where id = ? and ended_ms is null", nowMilliseconds, session);
        if (offReason && bot !== undefined) turnOff(Number(bot), offReason, nowMilliseconds);
      }),

    turnOff: (bot, reason, nowMilliseconds) => inTransaction(database, () => turnOff(bot, reason, nowMilliseconds)),

    saveBox: ({ address, createdAtMilliseconds }, held) => void change("update session set held = ? where address = ? and terminal_created_ms = ? and ended_ms is null and (held is null or held = 'typed text')", held, formatAddress(address), createdAtMilliseconds),

    startRemoval: (bot, nowMilliseconds) => void change("update bot set is_on = 0, off_reason = null, removing_ms = ? where id = ? and removed_ms is null and removing_ms is null", nowMilliseconds, bot),

    saveKeys: ({ address, createdAtMilliseconds }, nowMilliseconds) => void change("update session set used_ms = ? where address = ? and terminal_created_ms = ? and ended_ms is null", nowMilliseconds, formatAddress(address), createdAtMilliseconds),

    closedAtLimit: (bot) => {
      const row = one("select limit_closes, (select count(*) from session where session.bot = delivery.bot and session.id > delivery.limit_closes) as opened from delivery where bot = ? and ended_ms is null and limit_closing = 'closing' and session = limit_closes", bot);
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
