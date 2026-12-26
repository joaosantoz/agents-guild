import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import type { AgentLimit, Delivery, SavedLimit } from "../../core/ports/deliveries.ts";

type Row = Readonly<Record<string, SQLOutputValue>>;

const numberOrNull = (value: SQLOutputValue | undefined) => (typeof value === "number" ? value : null);

function agentLimitOf(row: Row): AgentLimit {
  return { sinceMilliseconds: numberOrNull(row["since_ms"]), untilMilliseconds: numberOrNull(row["until_ms"]), overAtMilliseconds: numberOrNull(row["over_ms"]), wokeAtMilliseconds: numberOrNull(row["woke_ms"]) };
}

export type UsageLimits = {
  readonly all: () => ReadonlyMap<string, AgentLimit>;
  readonly of: (bot: number) => AgentLimit | null;
  readonly wasHeld: (bot: number, limit: AgentLimit | null) => boolean;
  // Says if an answer that came after this refusal already proved that the limit is over.
  readonly refused: (bot: number, limit: SavedLimit) => boolean;
  readonly woke: (bot: number, nowMilliseconds: number) => void;
  readonly ended: (bot: number, nowMilliseconds: number) => readonly number[];
};

export const limitColumns = "limit_of = ?, limit_model = ?, limit_until_ms = ?, limit_since_ms = ?, limit_refused_ms = ?, limit_next = ?, limit_closes = ?, limit_closing = ?";

export const valuesOfLimit = ({ limit }: Delivery): readonly SQLInputValue[] =>
  limit ? [limit.of, limit.model, limit.untilMilliseconds, limit.sinceMilliseconds, limit.refusedAtMilliseconds, limit.next, limit.question?.session ?? null, limit.question?.state ?? null] : [null, null, null, null, null, null, null, null];

export function savedLimitOf(row: Row): SavedLimit | null {
  if (row["limit_of"] === null) return null;
  const next = row["limit_next"];
  return {
    of: row["limit_of"] === "model" ? "model" : "account",
    model: typeof row["limit_model"] === "string" ? row["limit_model"] : null,
    untilMilliseconds: numberOrNull(row["limit_until_ms"]),
    sinceMilliseconds: Number(row["limit_since_ms"]),
    refusedAtMilliseconds: Number(row["limit_refused_ms"]),
    next: next === "now" || next === "ended" ? next : "hour",
    question: row["limit_closes"] === null ? null : { session: Number(row["limit_closes"]), state: row["limit_closing"] === "closing" ? "closing" : "left" },
  };
}

export function createUsageLimits(database: DatabaseSync): UsageLimits {
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const write = (sql: string, ...values: readonly SQLInputValue[]) => void database.prepare(sql).run(...values);
  const agentOf = (bot: number) => String(one("select agent from bot where id = ?", bot)?.["agent"]);

  return {
    all: () => new Map(database.prepare("select * from agent_limit order by agent").all().map((row) => [String(row["agent"]), agentLimitOf(row)])),

    of: (bot) => {
      const row = one("select agent_limit.* from agent_limit join bot on bot.agent = agent_limit.agent where bot.id = ?", bot);
      return row ? agentLimitOf(row) : null;
    },

    wasHeld: (bot, limit) => {
      const end = limit?.overAtMilliseconds ?? limit?.untilMilliseconds ?? null;
      return end !== null && one("select 1 from delivery join message on message.id = delivery.message where delivery.bot = ? and delivery.state = 'waiting' and (message.created_ms < ? or exists (select 1 from left_work where goes_on = delivery.id))", bot, end) !== undefined;
    },

    // A refusal without an hour says nothing about the hour that another one gave.
    refused: (bot, { of, untilMilliseconds, refusedAtMilliseconds }) => {
      const agent = agentOf(bot);
      write("insert into agent_limit (agent) values (?) on conflict do nothing", agent);
      if (of === "model") return false;
      const saved = one("select since_ms, over_ms from agent_limit where agent = ?", agent);
      const isOver = refusedAtMilliseconds <= (numberOrNull(saved?.["over_ms"]) ?? -Infinity);
      // The conversations are read one by one, so an old refusal can be read after a newer one.
      if (isOver || refusedAtMilliseconds < (numberOrNull(saved?.["since_ms"]) ?? -Infinity)) return isOver;
      write(
        "update agent_limit set since_ms = ?2, until_ms = coalesce(?3, case when over_ms is null and until_ms > ?2 then until_ms end), over_ms = null where agent = ?1",
        agent, refusedAtMilliseconds, untilMilliseconds,
      );
      return false;
    },

    woke: (bot, nowMilliseconds) => write("update agent_limit set woke_ms = ? where agent = ?", nowMilliseconds, agentOf(bot)),

    ended: (bot, nowMilliseconds) => {
      const agent = agentOf(bot);
      write("update agent_limit set over_ms = ? where agent = ?", nowMilliseconds, agent);
      return database.prepare("select distinct delivery.bot from delivery join bot on bot.id = delivery.bot where bot.agent = ? and delivery.ended_ms is null order by delivery.bot").all(agent).map((row) => Number(row["bot"]));
    },
  };
}
