import { charactersOf, type Direction, type Entry, type Page, type PageLimits, pageLimits } from "../../core/ports/conversations.ts";
import { type Fields, parsed, textOf } from "./fields.ts";
import { endOfLines, linesAfter, type Line, linesBefore, type Point, pointInSameFile, type Useless } from "./file.ts";
import { inTurn } from "./turns.ts";

export type PageFormat = {
  readonly uselessWhenLong: readonly Useless[];
  // Left out, the time of a line is its "timestamp".
  readonly timeOf?: (line: Fields) => number | null;
  readonly entriesOf: (line: Fields, atMilliseconds: number) => readonly Entry[];
};

type Piece = { readonly start: number; readonly entries: readonly Entry[] };

// Some programs write the year 1 when they have no time. A position has only times from 1970 on.
export function timeOfText(value: unknown): number | null {
  const time = Date.parse(textOf(value) ?? "");
  return time >= 0 ? time : null;
}

export const timeIn = (line: Fields): number | null => timeOfText(line.timestamp);

export const textFor = ({ offset, proof }: Point) => `${offset}:${proof}`;

export function pointIn(text: string | null): Point | null {
  const [, offset, proof] = /^(\d{1,15}):([\w-]{16})$/.exec(text ?? "") ?? [];
  return offset === undefined || proof === undefined ? null : { offset: Number(offset), proof };
}

function countThatFits(pieces: readonly Piece[], used: number, { characters }: PageLimits): number {
  let total = used;
  const over = pieces.findIndex(({ entries }) => {
    const isOver = total > 0 && total + charactersOf(entries) > characters;
    total += charactersOf(entries);
    return isOver;
  });
  return over === -1 ? pieces.length : over;
}

export function createPages({ uselessWhenLong, entriesOf, timeOf = timeIn }: PageFormat) {
  async function timeBefore(path: string, known: Point, offset: number): Promise<number> {
    const point = await pointInSameFile(path, known, offset);
    if (!point) return 0;
    const found = await inTurn("page", () => linesBefore(path, point, uselessWhenLong));
    const time = found?.lines.map(({ text }) => timeOf(parsed(text))).findLast((other) => other !== null) ?? null;
    if (time !== null || !found?.start) return time ?? 0;
    return timeBefore(path, point, found.start);
  }

  async function piecesOf(path: string, known: Point, lines: readonly Line[]): Promise<readonly Piece[]> {
    const pieces: Piece[] = [];
    let time: number | null = null;
    for (const { text, start } of lines) {
      const line = parsed(text);
      time = timeOf(line) ?? time;
      if (time === null && entriesOf(line, 0).length) time = await timeBefore(path, known, start);
      pieces.push({ start, entries: entriesOf(line, time ?? 0) });
    }
    return pieces;
  }

  async function readBack(path: string, from: Point, limits: PageLimits): Promise<Omit<Page, "hasNewer" | "startsAgain"> | null> {
    let entries: readonly Entry[] = [];
    let start = from;
    let isFull = false;
    while (start.offset > 0 && !isFull && from.offset - start.offset < limits.scanned) {
      const known = start;
      const found = await inTurn("page", () => linesBefore(path, known, uselessWhenLong));
      if (!found) return null;
      const pieces = await piecesOf(path, known, found.lines);
      const kept = pieces.slice(pieces.length - countThatFits(pieces.toReversed(), charactersOf(entries), limits));
      isFull = kept.length < pieces.length;
      const next = await pointInSameFile(path, known, isFull ? (kept[0]?.start ?? known.offset) : found.start);
      if (!next) return null;
      entries = [...kept.flatMap((piece) => piece.entries), ...entries];
      start = next;
    }
    return { entries, older: start.offset > 0 ? textFor(start) : null, newer: textFor(from) };
  }

  async function readOn(path: string, from: Point, limits: PageLimits): Promise<Omit<Page, "startsAgain"> | null> {
    let entries: readonly Entry[] = [];
    let end = from;
    let isFull = false;
    let hasNewer = true;
    while (hasNewer && !isFull && end.offset - from.offset < limits.scanned) {
      const known = end;
      const found = await inTurn("page", () => linesAfter(path, known, uselessWhenLong));
      if (!found) return null;
      const pieces = await piecesOf(path, known, found.lines);
      const count = countThatFits(pieces, charactersOf(entries), limits);
      isFull = count < pieces.length;
      hasNewer = isFull || found.hasMore;
      const next = await pointInSameFile(path, known, pieces[count]?.start ?? found.end);
      if (!next) return null;
      entries = [...entries, ...pieces.slice(0, count).flatMap((piece) => piece.entries)];
      end = next;
    }
    return { entries, older: from.offset > 0 ? textFor(from) : null, newer: textFor(end), hasNewer };
  }

  async function readLast(path: string, startsAgain: boolean, limits: PageLimits): Promise<Page> {
    const last = await readBack(path, await inTurn("page", () => endOfLines(path)), limits);
    return last ? { ...last, hasNewer: false, startsAgain } : readLast(path, true, limits);
  }

  return async (path: string, position: string | null, direction: Direction, limits: PageLimits = pageLimits): Promise<Page> => {
    if (position === null) return readLast(path, false, limits);
    const from = pointIn(position);
    const page = from && (await (direction === "on" ? readOn(path, from, limits) : readBack(path, from, limits)));
    return page ? { hasNewer: true, ...page, startsAgain: false } : readLast(path, true, limits);
  };
}
