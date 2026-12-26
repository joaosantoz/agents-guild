import { DatabaseSync } from "node:sqlite";
import { parentPort, workerData } from "node:worker_threads";
import type { CopyToRead } from "./copies.ts";
import { countsOf, requireIntact, textOf } from "./rows.ts";

// It runs in a thread of its own, because the check of a large copy takes long and would hold the whole server.
const { path, isNew }: CopyToRead = workerData;

function markAsCopy(): void {
  const database = new DatabaseSync(path);
  try {
    database.exec("pragma journal_mode = delete; update team set is_copy = 1");
  } finally {
    database.close();
  }
}

if (isNew) markAsCopy();
const database = new DatabaseSync(path, { readOnly: true });
try {
  requireIntact(database);
  parentPort?.postMessage({ team: textOf(database, "select id from team"), counts: countsOf(database) }, []);
} finally {
  database.close();
}
