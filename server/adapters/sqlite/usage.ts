import { createHash } from "node:crypto";
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import type { AccountLimit, UsageStore, UsageTokens } from "../../core/ports/usage.ts";
import { inTransaction } from "./rows.ts";

const digestBits = 52;

// SQLite has 64 bits for a number and JavaScript has 53.
const digestOf = (id: string): number => Number(createHash("sha256").update(id).digest().readBigUInt64BE() >> BigInt(64 - digestBits));

const numberOrNull = (value: SQLOutputValue | undefined) => (typeof value === "number" ? value : null);
const textOrNull = (value: SQLOutputValue | undefined) => (typeof value === "string" ? value : null);

const tokensOf = (row: Readonly<Record<string, SQLOutputValue>>): UsageTokens => ({
  input: Number(row["input"]), cacheWritten: Number(row["cache_written"]), cacheRead: Number(row["cache_read"]), output: Number(row["output"]),
  ...(row["written_not_told"] === 1 && { writtenNotTold: true }),
});

export function createUsageStore(database: DatabaseSync): UsageStore {
  const all = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).all(...values);
  const one = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).get(...values);
  const run = (sql: string, ...values: readonly SQLInputValue[]) => database.prepare(sql).run(...values);

  const adding = (table: "usage_day" | "usage_quarter", time: "day" | "start_ms") =>
    database.prepare(`insert into ${table} (file, ${time}, model, input, cache_written, cache_read, output, written_not_told) values (?, ?, ?, ?, ?, ?, ?, ?)
      on conflict do update set input = input + excluded.input, cache_written = cache_written + excluded.cache_written, cache_read = cache_read + excluded.cache_read, output = output + excluded.output, written_not_told = max(written_not_told, excluded.written_not_told)`);

  const sumsIn = (table: "usage_day" | "usage_quarter", period: string, ...values: readonly SQLInputValue[]) =>
    all(
      `select usage_file.bot, ${table}.model, sum(input) as input, sum(cache_written) as cache_written, sum(cache_read) as cache_read, sum(output) as output, max(written_not_told) as written_not_told
        from ${table} join usage_file on usage_file.id = ${table}.file join bot on bot.id = usage_file.bot
        where bot.project = ?1 and ${period} group by usage_file.bot, ${table}.model order by usage_file.bot, ${table}.model`,
      ...values,
    ).map((row) => ({ bot: Number(row["bot"]), model: String(row["model"]), tokens: tokensOf(row) }));

  return {
    bots: () =>
      all("select bot.*, usage_reading.read_ms from bot left join usage_reading on usage_reading.bot = bot.id order by bot.id").map((row) => ({
        id: Number(row["id"]),
        project: Number(row["project"]),
        name: String(row["name"]),
        agent: String(row["agent"]),
        folder: String(row["folder"]),
        removedAtMilliseconds: numberOrNull(row["removed_ms"]),
        readAtMilliseconds: numberOrNull(row["read_ms"]),
      })),

    hasProject: (project) => one("select 1 from project where id = ?", project) !== undefined,

    file: (path) => {
      const row = one("select bot, position from usage_file where path = ?", path);
      return row ? { bot: Number(row["bot"]), position: textOrNull(row["position"]) } : null;
    },

    filesOf: (bot) => all("select path from usage_file where bot = ?", bot).map((row) => String(row["path"])),

    save: (path, bot, position, answers) =>
      inTransaction(database, () => {
        run("insert into usage_file (path, bot, position) values (?1, ?2, ?3) on conflict (path) do update set position = ?3", path, bot, position);
        const file = Number(one("select id from usage_file where path = ?", path)?.["id"]);
        const isNew = database.prepare("insert into usage_answer (digest) values (?) on conflict do nothing");
        const [addToDay, addToQuarter] = [adding("usage_day", "day"), adding("usage_quarter", "start_ms")];
        answers.filter(({ id }) => isNew.run(digestOf(id)).changes).forEach(({ day, quarterMilliseconds, model, tokens: { input, cacheWritten, cacheRead, output, writtenNotTold } }) => {
          addToDay.run(file, day, model, input, cacheWritten, cacheRead, output, Number(writtenNotTold ?? false));
          addToQuarter.run(file, quarterMilliseconds, model, input, cacheWritten, cacheRead, output, Number(writtenNotTold ?? false));
        });
      }),

    saveReadings: (readings) =>
      inTransaction(database, () => readings.forEach((readAtMilliseconds, bot) => run("insert into usage_reading (bot, read_ms) values (?1, ?2) on conflict do update set read_ms = ?2", bot, readAtMilliseconds))),

    firstDay: (project) => textOrNull(one("select min(day) as day from usage_day join usage_file on usage_file.id = usage_day.file join bot on bot.id = usage_file.bot where bot.project = ?", project)?.["day"]),

    sums: (project, firstDay, beforeDay) => sumsIn("usage_day", "day >= ?2 and (?3 is null or day < ?3)", project, firstDay, beforeDay ?? null),

    sumsBetween: (project, fromMilliseconds, toMilliseconds) => sumsIn("usage_quarter", "start_ms >= ?2 and start_ms < ?3", project, fromMilliseconds, toMilliseconds),

    quartersSince: () => numberOrNull(one("select start_ms from usage_quarter_start")?.["start_ms"]),

    projectOf: (session) => numberOrNull(one("select bot.project from session join bot on bot.id = session.bot where session.id = ? and session.ended_ms is null and bot.removed_ms is null", session)?.["project"]),

    limits: (agent) => {
      const row = one("select read_ms, limits from usage_limits where agent = ? and limits is not null", agent);
      if (!row) return null;
      const limits: readonly AccountLimit[] = JSON.parse(String(row["limits"]));
      return { readAtMilliseconds: Number(row["read_ms"]), limits };
    },

    saveLimits: (agent, saved) => void run("insert into usage_limits (agent, read_ms, limits) values (?1, ?2, ?3) on conflict do update set read_ms = ?2, limits = ?3", agent, saved?.readAtMilliseconds ?? null, saved && JSON.stringify(saved.limits)),
  };
}
