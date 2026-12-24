import { readdir, realpath, stat } from "node:fs/promises";
import { basename, join } from "node:path";
import { type Conversations, type Entry, marksIn, type Reading } from "../../core/ports/conversations.ts";
import { type Fields, parsed, textOf } from "./fields.ts";
import { findLastLine, readFirstLine, readLines } from "./file.ts";

export type Format = {
  readonly root: string;
  readonly folderName: (folder: string) => string;
  readonly uselessWhenLong: readonly string[];
  readonly isSubagent: (firstLine: Fields) => boolean;
  readonly entriesOf: (line: Fields, atMilliseconds: number) => readonly Entry[];
};

type Position = { readonly offset: number; readonly time: number };

const ending = ".jsonl";
const isMissing = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";

function timeOf(line: Fields, previous: number): number {
  const time = Date.parse(textOf(line.timestamp) ?? "");
  return Number.isNaN(time) ? previous : time;
}

function positionOf(text: string | null): Position {
  if (text === null) return { offset: 0, time: 0 };
  const [, offset, time] = /^(\d+):(\d+)$/.exec(text) ?? [];
  if (offset === undefined || time === undefined) throw new Error("The position of the conversation isn't valid");
  return { offset: Number(offset), time: Number(time) };
}

async function newestFirst(place: string, sinceMilliseconds: number) {
  const names = await readdir(place).catch((error: unknown) => {
    if (isMissing(error)) return [];
    throw error;
  });
  const files = await Promise.all(names.filter((name) => name.endsWith(ending)).map(async (name) => ({ path: join(place, name), changed: (await stat(join(place, name))).mtimeMs })));
  return files.filter(({ changed }) => changed >= Math.floor(sinceMilliseconds / 1000) * 1000).toSorted((one, other) => other.changed - one.changed);
}

let lastUse: Promise<unknown> = Promise.resolve();

function oneAtATime<Result>(use: () => Promise<Result>): Promise<Result> {
  const result = lastUse.then(use);
  lastUse = result.catch(() => undefined);
  return result;
}

export function createConversations({ root, folderName, uselessWhenLong, isSubagent, entriesOf }: Format): Conversations {
  const placeOf = async (folder: string) => {
    const real = await realpath(folder).catch((error: unknown) => {
      if (isMissing(error)) return folder;
      throw error;
    });
    return join(root, folderName(real));
  };

  const search = async (folder: string, mark: string, sinceMilliseconds: number) => {
    const isProof = (text: string) => entriesOf(parsed(text), 0).some((entry) => entry.kind === "received" && marksIn(entry.text).includes(mark));
    for (const { path } of await newestFirst(await placeOf(folder), sinceMilliseconds)) {
      const line = await findLastLine(path, mark, isProof);
      if (line && !isSubagent(parsed((await readFirstLine(path)) ?? ""))) return { conversation: basename(path, ending), position: `${line.start}:${timeOf(parsed(line.text), 0)}` };
    }
    return null;
  };

  const readFrom = async (folder: string, conversation: string, position: string | null): Promise<Reading> => {
    if (basename(conversation) !== conversation) throw new Error("The name of the conversation isn't valid");
    const from = positionOf(position);
    const { lines, end, startsAgain, hasMore } = await readLines(join(await placeOf(folder), `${conversation}${ending}`), from.offset, uselessWhenLong);
    const entries: Entry[] = [];
    let time = startsAgain ? 0 : from.time;
    for (const text of lines) {
      const line = parsed(text);
      time = timeOf(line, time);
      entries.push(...entriesOf(line, time));
    }
    return { entries, position: `${end}:${time}`, startsAgain, hasMore };
  };

  return {
    find: (folder, mark, sinceMilliseconds) => oneAtATime(() => search(folder, mark, sinceMilliseconds)),
    read: (folder, conversation, position) => oneAtATime(() => readFrom(folder, conversation, position)),
  };
}
