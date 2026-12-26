import type { DatabaseSync, StatementSync } from "node:sqlite";
import type { BrowserStore } from "../../core/ports/browsers.ts";
import { inTransaction } from "./rows.ts";

export function createBrowserStore(database: DatabaseSync): BrowserStore {
  // Read each time that the server tells the pages its state, so it is prepared once.
  let prepared: StatementSync | null = null;
  const revision = () => (prepared ??= database.prepare("select count(*) as rows, max(id) as last, count(removed_ms) as removed, max(last_used_ms) as used, sum(seen) as seen from browser"));
  return {
    revision: () => Object.values(revision().get() ?? {}).map(Number).join(":"),
    list: () =>
      database.prepare("select id, name, added_ms, last_used_ms, removed_ms, seen from browser order by id").all().map((row) => ({
        id: Number(row["id"]),
        name: String(row["name"]),
        addedAtMilliseconds: Number(row["added_ms"]),
        lastUsedAtMilliseconds: Number(row["last_used_ms"]),
        removedAtMilliseconds: row["removed_ms"] === null ? null : Number(row["removed_ms"]),
        seen: Number(row["seen"]),
      })),
    add: ({ publicKey, origin, name }, most, nowMilliseconds) =>
      inTransaction(database, () => {
        const same = database.prepare("select id from browser where public_key = ?").get(publicKey);
        if (same) return { kind: "alreadyThere", browser: Number(same["id"]) };
        if (Number(database.prepare("select count(*) as count from browser where removed_ms is null").get()?.["count"]) >= most) return { kind: "tooMany" };
        const { lastInsertRowid } = database.prepare("insert into browser (public_key, origin, name, added_ms, last_used_ms) values (?1, ?2, ?3, ?4, ?4)").run(publicKey, origin, name, nowMilliseconds);
        return { kind: "added", browser: Number(lastInsertRowid) };
      }),
    keyOf: (browser) => {
      const row = database.prepare("select public_key, origin from browser where id = ?").get(browser);
      // A removed one has no key.
      return row?.["public_key"] instanceof Uint8Array ? { publicKey: row["public_key"], origin: String(row["origin"]) } : null;
    },
    used: (browser, nowMilliseconds) => void database.prepare("update browser set last_used_ms = ? where id = ?").run(nowMilliseconds, browser),
    saw: (browser, upTo) => void database.prepare("update browser set seen = max(seen, ?) where id = ?").run(upTo, browser),
    remove: (browser, nowMilliseconds) =>
      database.prepare("update browser set removed_ms = ?1, public_key = null where removed_ms is null and (?2 is null or id = ?2) returning id").all(nowMilliseconds, browser === "all" ? null : browser).map(({ id }) => Number(id)),
  };
}
