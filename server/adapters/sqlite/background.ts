import type { DatabaseSync } from "node:sqlite";
import type { BackgroundStore, Work, WorkCall } from "../../core/ports/background.ts";

const openQuery = `
  select session.id, session.bot, bot.agent, bot.folder, session.conversation, max(session.opened_ms, coalesce(session.conversation_ms, 0)) as proven_ms
  from session join bot on bot.id = session.bot where session.ended_ms is null and bot.removed_ms is null order by session.bot`;
const saveQuery = `
  insert into background (session, conversation, position, proven_ms, calls, works) select id, ?, ?, ?, ?, ? from session where id = ? and ended_ms is null
  on conflict (session) do update set conversation = excluded.conversation, position = excluded.position, proven_ms = excluded.proven_ms, calls = excluded.calls, works = excluded.works`;

export function createBackgroundStore(database: DatabaseSync): BackgroundStore {
  return {
    openSessions: () =>
      database.prepare(openQuery).all().map((row) => ({
        id: Number(row["id"]),
        bot: Number(row["bot"]),
        agent: String(row["agent"]),
        folder: String(row["folder"]),
        conversation: typeof row["conversation"] === "string" ? row["conversation"] : null,
        provenAtMilliseconds: Number(row["proven_ms"]),
      })),

    saved: (session) => {
      const row = database.prepare("select * from background where session = ? and conversation is not null").get(session);
      if (!row) return null;
      const calls: readonly WorkCall[] = JSON.parse(String(row["calls"]));
      const works: readonly Work[] = JSON.parse(String(row["works"]));
      return { conversation: String(row["conversation"]), position: typeof row["position"] === "string" ? row["position"] : null, provenAtMilliseconds: Number(row["proven_ms"]), calls, works };
    },

    save: (session, reading) => void database.prepare(saveQuery).run(reading?.conversation ?? null, reading?.position ?? null, reading?.provenAtMilliseconds ?? null, JSON.stringify(reading?.calls ?? []), JSON.stringify(reading?.works ?? []), session),
  };
}
