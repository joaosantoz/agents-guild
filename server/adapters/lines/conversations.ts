import { readdir, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { type Conversations, type Entry, type Found, marksIn, type Reading } from "../../core/ports/conversations.ts";
import { type Fields, parsed } from "./fields.ts";
import { findFirstLine, findLastLine, type Line, readFirstLine, readLines, type Useless } from "./file.ts";
import { createPages, timeIn } from "./page.ts";
import { createPlaces, ending, type Placing, unlessMissing } from "./places.ts";
import { inTurn } from "./turns.ts";

export type Format = Placing & {
  readonly uselessWhenLong: readonly Useless[];
  readonly isSubagent: (firstLine: Fields) => boolean;
  readonly entriesOf: (line: Fields, atMilliseconds: number) => readonly Entry[];
  readonly worksOf?: (line: Fields, atMilliseconds: number) => readonly Entry[];
  readonly receiptsOf?: (line: Fields, atMilliseconds: number) => readonly Entry[];
};

// The lines of a conversation aren't in the exact order of their times.
const disorderMilliseconds = 60_000;

type Position = { readonly offset: number; readonly time: number };

const timeOf = (line: Fields, previous: number): number => timeIn(line) ?? previous;

function positionOf(text: string | null): Position {
  if (text === null) return { offset: 0, time: 0 };
  const [, offset, time] = /^(\d+):(\d+)$/.exec(text) ?? [];
  if (offset === undefined || time === undefined) throw new Error("The position of the conversation isn't valid");
  return { offset: Number(offset), time: Number(time) };
}

async function newestFirst(place: string, sinceMilliseconds: number) {
  const names = await unlessMissing(readdir(place), []);
  const files = await Promise.all(names.filter((name) => name.endsWith(ending)).map(async (name) => ({ path: join(place, name), changed: (await stat(join(place, name))).mtimeMs })));
  return files.filter(({ changed }) => changed >= Math.floor(sinceMilliseconds / 1000) * 1000).toSorted((one, other) => other.changed - one.changed);
}

function foundAt(path: string, { text, start }: Line): Found {
  const arrivedAtMilliseconds = timeOf(parsed(text), 0);
  return { conversation: basename(path, ending), position: `${start}:${arrivedAtMilliseconds}`, arrivedAtMilliseconds };
}

export function createConversations({ root, folderName, uselessWhenLong, isSubagent, entriesOf, worksOf = () => [], receiptsOf }: Format): Conversations {
  const { placeOf, fileOf } = createPlaces({ root, folderName });

  const search = async (folder: string, mark: string, sinceMilliseconds: number) => {
    const isProof = (text: string) => entriesOf(parsed(text), 0).some((entry) => entry.kind === "received" && marksIn(entry.text).includes(mark));
    for (const { path } of await newestFirst(await placeOf(folder), sinceMilliseconds)) {
      const line = await findLastLine(path, mark, isProof);
      if (line && !isSubagent(parsed((await readFirstLine(path)) ?? ""))) return foundAt(path, line);
    }
    return null;
  };

  // The agent can show a receipt again, so only the first one tells the turn that gave the result.
  const searchReceipt = async (receiptsIn: NonNullable<Format["receiptsOf"]>, folder: string, receipt: string, givenAtMilliseconds: number) => {
    const isProof = (text: string) => receiptsIn(parsed(text), 0).some((entry) => entry.kind === "receipt" && entry.receipt === receipt);
    const isTooOld = (text: string) => (timeIn(parsed(text)) ?? Infinity) < givenAtMilliseconds - disorderMilliseconds;
    const found: Found[] = [];
    for (const { path } of await newestFirst(await placeOf(folder), givenAtMilliseconds)) {
      const line = await findFirstLine(path, receipt, isProof, isTooOld);
      if (line) found.push(foundAt(path, line));
    }
    return found.toSorted((one, other) => one.arrivedAtMilliseconds - other.arrivedAtMilliseconds)[0] ?? null;
  };

  const exists = async (folder: string, conversation: string) => {
    const file = await unlessMissing(stat(await fileOf(folder, conversation)), null);
    return file?.isFile() ?? false;
  };

  const readFrom = async (folder: string, conversation: string, position: string | null): Promise<Reading> => {
    const file = await fileOf(folder, conversation);
    const from = positionOf(position);
    const { lines, end, startsAgain, hasMore } = await readLines(file, from.offset, uselessWhenLong);
    const entries: Entry[] = [];
    let time = startsAgain ? 0 : from.time;
    for (const text of lines) {
      const line = parsed(text);
      time = timeOf(line, time);
      entries.push(...worksOf(line, time), ...(receiptsOf?.(line, time) ?? []), ...entriesOf(line, time));
    }
    return { entries, position: `${end}:${time}`, startsAgain, hasMore };
  };

  const readPage = createPages({ uselessWhenLong, entriesOf });

  return {
    exists,
    ...(receiptsOf && { findReceipt: (folder, receipt, givenAtMilliseconds) => inTurn("queue", () => searchReceipt(receiptsOf, folder, receipt, givenAtMilliseconds)) }),
    find: (folder, mark, sinceMilliseconds) => inTurn("queue", () => search(folder, mark, sinceMilliseconds)),
    read: (folder, conversation, position) => inTurn("queue", () => readFrom(folder, conversation, position)),
    readPage: async (folder, conversation, position, direction) => readPage(await fileOf(folder, conversation), position, direction),
  };
}
