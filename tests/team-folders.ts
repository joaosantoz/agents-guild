import assert from "node:assert/strict";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { TestContext } from "node:test";

export function temporaryFolder(context: TestContext): string {
  const parent = realpathSync(tmpdir());
  const folder = mkdtempSync(join(parent, "agents-guild-team-"));
  context.after(() => {
    assert.equal(dirname(folder), parent);
    assert.match(folder, /\/agents-guild-team-\w{6}$/);
    rmSync(folder, { recursive: true });
  });
  return folder;
}

export function withDatabase<Result>(path: string, use: (database: DatabaseSync) => Result): Result {
  const database = new DatabaseSync(path, { timeout: 5000 });
  try {
    return use(database);
  } finally {
    database.close();
  }
}

export const rowsIn = (path: string, sql: string): readonly unknown[] => withDatabase(path, (database) => database.prepare(sql).all().map((row) => Object.values(row)));

export const writeIn = (path: string, sql: string): void => withDatabase(path, (database) => database.exec(sql));
