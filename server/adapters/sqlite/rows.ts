import type { DatabaseSync } from "node:sqlite";

export type Counts = ReadonlyMap<string, number>;

export function numberOf(database: DatabaseSync, sql: string): number {
  const [value] = Object.values(database.prepare(sql).get() ?? {});
  if (typeof value !== "number") throw new Error(`"${sql}" gave no number`);
  return value;
}

export function textOf(database: DatabaseSync, sql: string): string {
  const [value] = Object.values(database.prepare(sql).get() ?? {});
  if (typeof value !== "string") throw new Error(`"${sql}" gave no text`);
  return value;
}

export function tablesOf(database: DatabaseSync): readonly string[] {
  return database.prepare("select name from sqlite_schema where type = 'table' and name not like 'sqlite!_%' escape '!'").all().map(({ name }) => String(name));
}

export const countsOf = (database: DatabaseSync): Counts => new Map(tablesOf(database).map((table) => [table, numberOf(database, `select count(*) from "${table}"`)]));

export const tableWithFewerRows = (counts: Counts, others: Counts): string | null => [...others].find(([table, count]) => (counts.get(table) ?? count) < count)?.[0] ?? null;

// node:sqlite throws on a number that JavaScript can't hold, and the whole query fails with it.
export const isReadable = (...columns: readonly string[]): string => columns.map((column) => `coalesce(${column}, 0) between ${Number.MIN_SAFE_INTEGER} and ${Number.MAX_SAFE_INTEGER}`).join(" and ");

export function requireIntact(database: DatabaseSync): void {
  const answer = textOf(database, "pragma quick_check(1)");
  if (answer !== "ok") throw new Error(answer);
}

export function inTransaction<Result>(database: DatabaseSync, write: () => Result): Result {
  database.exec("begin immediate");
  try {
    const result = write();
    database.exec("commit");
    return result;
  } catch (error) {
    if (database.isTransaction) database.exec("rollback");
    throw error;
  }
}
