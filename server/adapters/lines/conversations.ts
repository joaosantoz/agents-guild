import { stat } from "node:fs/promises";
import { type Conversations, type Entry, firstArrived, type Found, marksIn, type Reading, type Sought } from "../../core/ports/conversations.ts";
import { type Fields, parsed } from "./fields.ts";
import { findFirstLine, type Line, pointOf, pointOfTime, readFirstLine, readLines } from "./file.ts";
import { failuresOf } from "./long-failures.ts";
import { createPages, type PageFormat, textFor, timeIn } from "./page.ts";
import { type ConversationFile, createPlaces, type Places, type Placing, unlessMissing } from "./places.ts";
import { readStep, type StepFormat } from "./step.ts";
import { inTurn } from "./turns.ts";

export type Format = PageFormat & {
  // Left out, a step can't be opened.
  readonly steps?: StepFormat;
  readonly isSubagent: (firstLine: Fields) => boolean;
  readonly worksOf?: (line: Fields, atMilliseconds: number) => readonly Entry[];
  readonly receiptsOf?: (line: Fields, atMilliseconds: number) => readonly Entry[];
  // Only for a page, because the readers of the turns don't need them.
  readonly answersOf?: (line: Fields, atMilliseconds: number) => readonly Entry[];
};

const toolResult = `"type":"tool_result"`;

// The lines of a conversation aren't in the exact order of their times.
const disorderMilliseconds = 60_000;

type Position = { readonly offset: number; readonly time: number };

export function positionOf(text: string | null): Position {
  if (text === null) return { offset: 0, time: 0 };
  const [, offset, time] = /^(\d+):(\d+)$/.exec(text) ?? [];
  if (offset === undefined || time === undefined) throw new Error("The position of the conversation isn't valid");
  return { offset: Number(offset), time: Number(time) };
}

// One wrong entry of the folder must not stop the search: a link without a target, a folder, or a file deleted after the list. A file that exists and can't be read is still an error.
async function newestFirst(files: readonly ConversationFile[], sinceMilliseconds: number) {
  const seen = await Promise.all(files.map(async (file) => ({ file, state: await unlessMissing(stat(file.path), null) })));
  const dated = seen.flatMap(({ file, state }) => (state?.isFile() ? [{ ...file, changed: state.mtimeMs }] : []));
  return dated.filter(({ changed }) => changed >= Math.floor(sinceMilliseconds / 1000) * 1000).toSorted((one, other) => other.changed - one.changed);
}

export const createConversations = ({ root, folderName, ...format }: Placing & Format): Conversations => conversationsIn(createPlaces({ root, folderName }), format);

export function conversationsIn({ fileOf, filesOf }: Places, { uselessWhenLong, isSubagent, entriesOf, worksOf = () => [], receiptsOf, answersOf = () => [], timeOf = timeIn, steps }: Format): Conversations {
  const foundAt = (conversation: string, { text, start }: Line): Found => {
    const arrivedAtMilliseconds = timeOf(parsed(text)) ?? 0;
    return { conversation, position: `${start}:${arrivedAtMilliseconds}`, arrivedAtMilliseconds };
  };

  const isProofOf = (mark: string) => (text: string) => entriesOf(parsed(text), 0).some((entry) => entry.kind === "received" && marksIn(entry.text).includes(mark));

  // The user can quote the header later, in this conversation or in another one, so the message is the first text with the mark.
  // A copy of a conversation has the same line with the same time, and the agent goes on in the one that changed last.
  const search = async (folder: string, mark: string, sinceMilliseconds: number, last?: string | null) => {
    const found: Found[] = [];
    for (const { conversation, path } of await newestFirst(await filesOf(folder, last), sinceMilliseconds)) {
      const line = await findFirstLine(path, mark, isProofOf(mark));
      if (line && !isSubagent(parsed((await readFirstLine(path)) ?? ""))) found.push(foundAt(conversation, line));
    }
    return firstArrived(found);
  };

  // The agent can show a receipt again, so only the first one tells the turn that gave the result.
  const searchReceipt = async (receiptsIn: NonNullable<Format["receiptsOf"]>, folder: string, receipt: string, givenAtMilliseconds: number, last?: string | null) => {
    const isProof = (text: string) => receiptsIn(parsed(text), 0).some((entry) => entry.kind === "receipt" && entry.receipt === receipt);
    const isTooOld = (text: string) => (timeOf(parsed(text)) ?? Infinity) < givenAtMilliseconds - disorderMilliseconds;
    const found: Found[] = [];
    for (const { conversation, path } of await newestFirst(await filesOf(folder, last), givenAtMilliseconds)) {
      const line = await findFirstLine(path, receipt, isProof, isTooOld);
      if (line) found.push(foundAt(conversation, line));
    }
    return firstArrived(found);
  };

  const exists = async (folder: string, conversation: string, looksAgain?: boolean) => {
    const file = await unlessMissing(stat(await fileOf(folder, conversation, looksAgain)), null);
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
      time = timeOf(line) ?? time;
      entries.push(...worksOf(line, time), ...(receiptsOf?.(line, time) ?? []), ...entriesOf(line, time));
    }
    return { entries, position: `${end}:${time}`, startsAgain, hasMore };
  };

  // A mark can need the whole file, so nothing waits for that search: neither the queue of the messages nor another page.
  const positionOfPage = async (path: string, sought: Sought): Promise<string | null> => {
    if ("atMilliseconds" in sought) return textFor(await inTurn("page", () => pointOfTime(path, sought.atMilliseconds, (text) => timeOf(parsed(text)))));
    const line = await findFirstLine(path, sought.mark, isProofOf(sought.mark));
    return line && textFor(await inTurn("page", () => pointOf(path, line.start)));
  };

  const failuresIn = (line: Fields, atMilliseconds: number): readonly Entry[] => (steps?.failedIn?.(line) ?? []).map((call) => ({ kind: "stepFailed", id: `${call}/failed`, atMilliseconds, call }));

  const readPage = createPages({
    uselessWhenLong: steps?.failedIn ? uselessWhenLong.map((useless) => (useless.content === toolResult ? { ...useless, shorter: failuresOf } : useless)) : uselessWhenLong,
    entriesOf: (line, time) => [...answersOf(line, time), ...entriesOf(line, time), ...failuresIn(line, time)],
    timeOf,
  });

  return {
    exists,
    ...(receiptsOf && { findReceipt: (folder, receipt, givenAtMilliseconds, last) => inTurn("queue", () => searchReceipt(receiptsOf, folder, receipt, givenAtMilliseconds, last)) }),
    find: (folder, mark, sinceMilliseconds, last) => inTurn("queue", () => search(folder, mark, sinceMilliseconds, last)),
    read: (folder, conversation, position) => inTurn("queue", () => readFrom(folder, conversation, position)),
    readPage: async (folder, conversation, position, direction, limits) => readPage(await fileOf(folder, conversation), position, direction, limits),
    // One at a time, as every reading of these files.
    ...(steps && {
      readStep: async (folder, conversation, sought) => {
        const path = await fileOf(folder, conversation);
        return inTurn("page", () => readStep(path, sought, { ...steps, entriesOf, timeOf }));
      },
    }),
    positionOf: async (folder, conversation, sought) => positionOfPage(await fileOf(folder, conversation), sought),
  };
}
