import { readdirSync, readFileSync } from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import { messageOf, TeamDatabaseError } from "./files.ts";
import { inTransaction, numberOf } from "./rows.ts";

export type Migration = {
  readonly number: number;
  readonly sql: string;
};

export const migrationsFolder = new URL("migrations/", import.meta.url);

export function readMigrations(folder: URL = migrationsFolder): readonly Migration[] {
  const names = readdirSync(folder).toSorted();
  const wrong = names.find((name, index) => !/^\d{4}-[a-z-]+\.sql$/.test(name) || Number(name.slice(0, 4)) !== index + 1);
  if (wrong !== undefined) throw new Error(`The migration ${wrong} is out of order`);
  return names.map((name, index) => ({ number: index + 1, sql: readFileSync(new URL(name, folder), "utf8") }));
}

export const versionOf = (database: DatabaseSync): number => numberOf(database, "pragma user_version");

function turnKeys(database: DatabaseSync, state: "on" | "off"): void {
  database.exec(`pragma foreign_keys = ${state}`);
  if (numberOf(database, "pragma foreign_keys") !== (state === "on" ? 1 : 0)) throw new Error(`The foreign keys didn't turn ${state}`);
}

export function migrate(database: DatabaseSync, { number, sql }: Migration): void {
  turnKeys(database, "off");
  try {
    inTransaction(database, () => {
      database.exec(sql);
      const [broken] = database.prepare("pragma foreign_key_check").all();
      if (broken) throw new Error(`a row of ${String(broken["table"])} points to nothing`);
      database.exec(`pragma user_version = ${number}`);
    });
  } catch (error) {
    throw new TeamDatabaseError("migration", `Migration ${number} failed, and the database is as it was before it: ${messageOf(error)}`);
  } finally {
    turnKeys(database, "on");
  }
}
