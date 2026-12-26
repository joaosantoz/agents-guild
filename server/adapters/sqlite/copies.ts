import { randomUUID } from "node:crypto";
import { closeSync, fsyncSync, linkSync, openSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { backup, DatabaseSync } from "node:sqlite";
import type { CopyProblem, DailyCopy } from "../../core/ports/store.ts";
import { removeBotCopy } from "./bot-copies.ts";
import { entryAt, TeamDatabaseError } from "./files.ts";
import { countsOf, requireIntact, tableWithFewerRows, textOf, type Counts } from "./rows.ts";

const daysKept = 7;
const dailyName = /^team-\d{4}-\d{2}-\d{2}\.db$/;
const anyCopyName = /^(?:team-\d{4}-\d{2}-\d{2}|before-\d+(?:-\d{8}T\d{9}Z)?)\.db$/;
const unfinishedName = /^copying-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.part(?:-journal|-wal|-shm)?$/;

// They lose rows in normal use between two days, as when the user takes a permission back or a bot leaves a room, the silence of a bot that writes again, the old hours of the bots, and the oldest record of a send. Any other table counts, and a new copy is compared with the database in all of them.
export const tablesThatLoseRows: ReadonlySet<string> = new Set(["permission", "member", "category", "bot_category", "unproved_send", "silence", "work_piece"]);

type Content = { readonly team: string; readonly counts: Counts };

const filesIn = (folder: string, name: RegExp): readonly string[] =>
  readdirSync(folder, { withFileTypes: true }).filter((entry) => entry.isFile() && name.test(entry.name)).map((entry) => entry.name);

export const hasCopies = (folder: string): boolean => filesIn(folder, anyCopyName).length > 0;

export const removeUnfinishedCopies = (folder: string): void => filesIn(folder, unfinishedName).forEach((name) => rmSync(join(folder, name)));

function saveNames(folder: string): void {
  const descriptor = openSync(folder, "r");
  try {
    fsyncSync(descriptor);
  } finally {
    closeSync(descriptor);
  }
}

function contentOf(path: string): Content {
  const database = new DatabaseSync(path, { readOnly: true });
  try {
    requireIntact(database);
    return { team: textOf(database, "select id from team"), counts: countsOf(database) };
  } finally {
    database.close();
  }
}

function markAsCopy(path: string): void {
  const database = new DatabaseSync(path);
  try {
    database.exec("pragma journal_mode = delete; update team set is_copy = 1");
  } finally {
    database.close();
  }
}

function hasSameBytes(path: string, other: string): boolean {
  return statSync(path).size === statSync(other).size && readFileSync(path).equals(readFileSync(other));
}

const allPages = 2 ** 31 - 1;

async function copyWithItsOwnConnection(database: DatabaseSync, target: string): Promise<void> {
  const path = database.location();
  if (path === null) throw new TeamDatabaseError("copy", "A database in memory has no copy");
  const reader = new DatabaseSync(path, { readOnly: true });
  try {
    await backup(reader, target, { rate: allPages });
  } finally {
    reader.close();
  }
}

async function copyTo(database: DatabaseSync, folder: string, name: string, equals: readonly string[] = []): Promise<Content> {
  const unfinished = join(folder, `copying-${randomUUID()}.part`);
  closeSync(openSync(unfinished, "wx", 0o600));
  try {
    const before = countsOf(database);
    await copyWithItsOwnConnection(database, unfinished);
    markAsCopy(unfinished);
    const content = contentOf(unfinished);
    const table = tableWithFewerRows(content.counts, before);
    if (table) throw new TeamDatabaseError("copy", `The copy ${name} has fewer rows in ${table} than the database`);
    if (equals.some((equal) => hasSameBytes(unfinished, join(folder, equal)))) return content;
    linkSync(unfinished, join(folder, name));
    saveNames(folder);
    return content;
  } finally {
    ["", "-journal", "-wal", "-shm"].forEach((ending) => rmSync(`${unfinished}${ending}`, { force: true }));
  }
}

export async function copyBeforeMigration(database: DatabaseSync, folder: string, number: number, nowMilliseconds: number): Promise<void> {
  const time = new Date(nowMilliseconds).toISOString().replaceAll(/[-:.]/g, "");
  const name = entryAt(join(folder, `before-${number}.db`)) ? `before-${number}-${time}.db` : `before-${number}.db`;
  const earlier = filesIn(folder, anyCopyName).filter((file) => file.startsWith(`before-${number}.`) || file.startsWith(`before-${number}-`));
  await copyTo(database, folder, name, earlier);
}

function readContent(path: string): Content | null {
  try {
    return contentOf(path);
  } catch {
    return null;
  }
}

function problemWith(file: string, content: Content | null, today: string, copy: Content): CopyProblem | null {
  if (!content) return { kind: "unreadable", file };
  if (file > today) return { kind: "dateAfterToday", file };
  const table = tableWithFewerRows(copy.counts, new Map([...content.counts].filter(([name]) => !tablesThatLoseRows.has(name))));
  return table ? { kind: "fewerRows", file, table } : null;
}

const newestFirst = (folder: string): readonly string[] => filesIn(folder, dailyName).toSorted().toReversed();

// Reading a copy holds the whole server, so what waits goes on between two of them.
async function readEach(folder: string, files: readonly string[]): Promise<readonly { readonly file: string; readonly content: Content | null }[]> {
  const read: { readonly file: string; readonly content: Content | null }[] = [];
  for (const file of files) {
    await setImmediate();
    read.push({ file, content: readContent(join(folder, file)) });
  }
  return read;
}

const dayOfCopy = (file: string): string => file.slice("team-".length, -".db".length);

// The files of the bots go first, so a copy whose files can't be deleted is tried again on the next day.
function removeCopy(folder: string, file: string): CopyProblem | null {
  try {
    removeBotCopy(folder, dayOfCopy(file));
  } catch {
    return { kind: "filesNotDeleted", file };
  }
  rmSync(join(folder, file));
  return null;
}

async function removeOldCopies(folder: string, today: string, copy: Content): Promise<CopyProblem | null> {
  const files = newestFirst(folder).filter((file) => file !== today);
  const others = (await readEach(folder, files)).filter(({ content }) => !content || content.team === copy.team);
  const problem = others.map(({ file, content }) => problemWith(file, content, today, copy)).find((found) => found !== null) ?? null;
  if (problem) return problem;
  const removals = others.slice(daysKept - 1).map(({ file }) => removeCopy(folder, file));
  return removals.find((found) => found !== null) ?? null;
}

export async function copyDaily(database: DatabaseSync, folder: string, day: string): Promise<DailyCopy> {
  const today = `team-${day}.db`;
  if (!dailyName.test(today)) throw new TeamDatabaseError("copy", `${day} isn't a day`);
  const existing = entryAt(join(folder, today));
  if (existing?.isFile()) return { kind: "alreadyMade" };
  if (existing) throw new TeamDatabaseError("copy", `${join(folder, today)} isn't a common file`);
  const copy = await copyTo(database, folder, today);
  return { kind: "made", keptOldCopiesBecause: await removeOldCopies(folder, today, copy) };
}

export function lastGoodCopy(database: DatabaseSync, folder: string, today: string): string | null {
  const team = textOf(database, "select id from team");
  const file = newestFirst(folder).find((name) => name <= `team-${today}.db` && readContent(join(folder, name))?.team === team);
  return file ? dayOfCopy(file) : null;
}
