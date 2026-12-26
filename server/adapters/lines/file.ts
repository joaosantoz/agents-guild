import { createHash } from "node:crypto";
import { type FileHandle, open } from "node:fs/promises";

const lineBreak = 10;
const step = 1024 * 1024;
const longLine = step / 16;
const pageStep = step / 4;
const proofLength = 4096;
const searchStep = step / 16;

// A long line with this content isn't read, unless it has the other one, which has only ASCII. `shorter` can give another line in its place, with what still matters.
export type Useless = { readonly content: string; readonly unless?: RegExp; readonly shorter?: (line: Buffer) => string | null };

export type Line = { readonly text: string; readonly start: number };

export type Point = { readonly offset: number; readonly proof: string };

export type LinesBack = { readonly lines: readonly Line[]; readonly start: number };
export type LinesOn = { readonly lines: readonly Line[]; readonly end: number; readonly hasMore: boolean };

type Bytes = { readonly bytes: Buffer; readonly hasMore: boolean };

export type Part = {
  readonly lines: Iterable<string>;
  readonly end: number;
  readonly startsAgain: boolean;
  readonly hasMore: boolean;
  // After these lines there is only one that isn't complete.
  readonly isCut: boolean;
};

async function bytesAt(file: FileHandle, start: number, length: number): Promise<Buffer> {
  const buffer = Buffer.allocUnsafe(length);
  let filled = 0;
  while (filled < length) {
    const { bytesRead } = await file.read(buffer, filled, length - filled, start + filled);
    if (bytesRead === 0) return buffer.subarray(0, filled);
    filled += bytesRead;
  }
  return buffer;
}

async function withFile<Result>(path: string, use: (file: FileHandle, size: number) => Promise<Result>): Promise<Result> {
  const file = await open(path, "r");
  try {
    return await use(file, (await file.stat()).size);
  } finally {
    await file.close();
  }
}

const uselessIn = (line: Buffer, uselessWhenLong: readonly Useless[]): Useless | undefined => (line.length < longLine ? undefined : uselessWhenLong.find(({ content, unless }) => line.includes(content) && !unless?.test(line.toString("latin1"))));

function textOfLine(line: Buffer, uselessWhenLong: readonly Useless[]): string | null {
  const useless = uselessIn(line, uselessWhenLong);
  if (!useless) return line.toString("utf8");
  return useless.shorter?.(line) ?? null;
}

function* placedLines(bytes: Buffer, start: number, uselessWhenLong: readonly Useless[]): Iterable<Line> {
  let from = 0;
  for (let end = bytes.indexOf(lineBreak); end !== -1; end = bytes.indexOf(lineBreak, from)) {
    const line = bytes.subarray(from, end);
    const text = textOfLine(line, uselessWhenLong);
    if (text !== null) yield { text, start: start + from };
    from = end + 1;
  }
}

function* linesIn(bytes: Buffer, uselessWhenLong: readonly Useless[]): Iterable<string> {
  for (const { text } of placedLines(bytes, 0, uselessWhenLong)) yield text;
}

async function completeLines(file: FileHandle, start: number, size: number, length = step): Promise<Bytes> {
  const first = await bytesAt(file, start, Math.min(length, size - start));
  const parts = [first];
  let read = first.length;
  let end = first.lastIndexOf(lineBreak);
  if (end !== -1) return { bytes: first.subarray(0, end + 1), hasMore: start + read < size };
  while (end === -1 && start + read < size) {
    const part = await bytesAt(file, start + read, Math.min(step, size - start - read));
    if (part.length === 0) break;
    const found = part.indexOf(lineBreak);
    end = found === -1 ? -1 : read + found;
    parts.push(part);
    read += part.length;
  }
  return { bytes: end === -1 ? Buffer.alloc(0) : Buffer.concat(parts, end + 1), hasMore: end !== -1 && start + end + 1 < size };
}

export function readLines(path: string, position: number, uselessWhenLong: readonly Useless[]): Promise<Part> {
  return withFile(path, async (file, size) => {
    const isBetweenLines = position === 0 || (await bytesAt(file, position - 1, 1))[0] === lineBreak;
    const start = isBetweenLines ? position : 0;
    const { bytes, hasMore } = await completeLines(file, start, size);
    const end = start + bytes.length;
    return { lines: linesIn(bytes, uselessWhenLong), end, startsAgain: !isBetweenLines, hasMore, isCut: !hasMore && end < size };
  });
}

export function readFirstLine(path: string): Promise<string | null> {
  return withFile(path, async (file, size) => {
    const { bytes } = await completeLines(file, 0, Math.min(size, step));
    const end = bytes.indexOf(lineBreak);
    return end === -1 ? null : bytes.toString("utf8", 0, end);
  });
}

function eachLineBack(path: string, isLast: (bytes: Buffer, start: number) => boolean): Promise<void> {
  return withFile(path, async (file, size) => {
    let start = size;
    let isComplete = false;
    let after: readonly Buffer[] = [];
    const endsAt = (first: Buffer, offset: number) => isComplete && isLast(after.length ? Buffer.concat([first, ...after]) : first, offset);
    while (start > 0) {
      const length = Math.min(step, start);
      start -= length;
      const bytes = await bytesAt(file, start, length);
      let end = bytes.length;
      for (let found = bytes.lastIndexOf(lineBreak); found !== -1; found = end === 0 ? -1 : bytes.lastIndexOf(lineBreak, end - 1)) {
        if (endsAt(bytes.subarray(found + 1, end), start + found + 1)) return;
        isComplete = true;
        after = [];
        end = found;
      }
      after = isComplete ? [bytes.subarray(0, end), ...after] : [];
    }
    endsAt(Buffer.alloc(0), 0);
  });
}

// It reads back from the end, up to a line that is too old, or the whole file without `isTooOld`.
export async function findFirstLine(path: string, content: string, accepts: (text: string) => boolean, isTooOld?: (text: string) => boolean): Promise<Line | null> {
  const found: Line[] = [];
  await eachLineBack(path, (bytes, start) => {
    const hasContent = bytes.includes(content);
    if (!hasContent && !isTooOld) return false;
    const text = bytes.toString("utf8");
    if (hasContent && accepts(text)) found.push({ text, start });
    return isTooOld?.(text) ?? false;
  });
  return found.at(-1) ?? null;
}

export const startOfFile: Point = { offset: 0, proof: createHash("sha256").digest("base64url").slice(0, 16) };

async function pointAt(file: FileHandle, offset: number): Promise<Point> {
  const length = Math.min(proofLength, offset);
  return { offset, proof: createHash("sha256").update(await bytesAt(file, offset - length, length)).digest("base64url").slice(0, 16) };
}

async function endOf(file: FileHandle, size: number): Promise<Point> {
  let end = size;
  while (end > 0) {
    const length = Math.min(pageStep, end);
    const found = (await bytesAt(file, end - length, length)).lastIndexOf(lineBreak);
    if (found !== -1) return pointAt(file, end - length + found + 1);
    end -= length;
  }
  return pointAt(file, 0);
}

export const endOfLines = (path: string): Promise<Point> => withFile(path, endOf);

export const pointOf = (path: string, offset: number): Promise<Point> => withFile(path, (file) => pointAt(file, offset));

// The lines that begin after an offset and end before a limit, without the long ones, which are never whole in the memory.
async function* shortLines(file: FileHandle, after: number, limit: number): AsyncGenerator<Line> {
  let read = Math.max(after, 0);
  let start = read;
  let kept: Buffer = Buffer.alloc(0);
  let isLong = false;
  while (read < limit) {
    const bytes = await bytesAt(file, read, Math.min(searchStep, limit - read));
    if (bytes.length === 0) return;
    let from = 0;
    for (let end = bytes.indexOf(lineBreak); end !== -1; end = bytes.indexOf(lineBreak, from)) {
      if (!isLong && start > after) yield { text: Buffer.concat([kept, bytes.subarray(from, end)]).toString("utf8"), start };
      kept = Buffer.alloc(0);
      isLong = false;
      from = end + 1;
      start = read + from;
    }
    isLong ||= kept.length + bytes.length - from > pageStep;
    kept = isLong ? Buffer.alloc(0) : Buffer.concat([kept, bytes.subarray(from)]);
    read += bytes.length;
  }
}

export type LongLine = { readonly kind: "long"; readonly head: string; readonly tail: string };
// "end" is the end of the file, and without it the limit came first.
export type Seen = { readonly kind: "line"; readonly text: string } | LongLine | { readonly kind: "end" };

const long = (head: Buffer, tail: Buffer): LongLine => ({ kind: "long", head: head.toString("latin1"), tail: tail.toString("latin1") });

// A long line is never whole in the memory: only its beginning and its end, which can say what it is.
export async function* linesFrom(path: string, offset: number, limit: number): AsyncGenerator<Seen, void> {
  const file = await open(path, "r");
  try {
    let read = 0;
    let kept: readonly Buffer[] = [];
    let length = 0;
    let head: Buffer | null = null;
    while (read < limit) {
      const bytes = await bytesAt(file, offset + read, pageStep);
      if (bytes.length === 0) return yield { kind: "end" };
      let from = 0;
      for (let end = bytes.indexOf(lineBreak); end !== -1; end = bytes.indexOf(lineBreak, from)) {
        const line = Buffer.concat([...kept, bytes.subarray(from, end)]);
        yield head ? long(head, line.subarray(-proofLength)) : { kind: "line", text: line.toString("utf8") };
        kept = [];
        length = 0;
        head = null;
        from = end + 1;
      }
      const rest = bytes.subarray(from);
      kept = [...kept, rest];
      length += rest.length;
      if (length > step) {
        const whole = Buffer.concat(kept);
        head ??= Buffer.from(whole.subarray(0, proofLength));
        kept = [Buffer.from(whole.subarray(-proofLength))];
      }
      read += bytes.length;
    }
    if (head) yield long(head, Buffer.alloc(0));
  } finally {
    await file.close();
  }
}

// It looks at the middle of what is left, up to a small stretch, so it reads little of a large file. A line without a time says nothing, and the next one is asked.
export function pointOfTime(path: string, atMilliseconds: number, timeOf: (text: string) => number | null): Promise<Point> {
  return withFile(path, async (file, size) => {
    let low = 0;
    let high = size;
    while (high - low > searchStep) {
      const middle = Math.floor((low + high) / 2);
      let earlier: number | null = null;
      for await (const { text, start } of shortLines(file, middle - 1, high)) {
        const time = timeOf(text);
        if (time === null) continue;
        earlier = time < atMilliseconds ? start : null;
        break;
      }
      if (earlier === null) high = middle;
      low = earlier ?? low;
    }
    for await (const { text, start } of shortLines(file, low - 1, size)) if ((timeOf(text) ?? -1) >= atMilliseconds) return pointAt(file, start);
    return endOf(file, size);
  });
}

function withPoint<Result>(path: string, { offset, proof }: Point, use: (file: FileHandle, size: number) => Promise<Result>): Promise<Result | null> {
  return withFile(path, async (file, size) => (offset <= size && (await pointAt(file, offset)).proof === proof ? use(file, size) : null));
}

export function pointInSameFile(path: string, known: Point, offset: number): Promise<Point | null> {
  return withPoint(path, known, (file) => pointAt(file, offset));
}

export function linesBefore(path: string, point: Point, uselessWhenLong: readonly Useless[]): Promise<LinesBack | null> {
  return withPoint(path, point, async (file) => {
    let start = point.offset;
    let after: readonly Buffer[] = [];
    while (start > 0) {
      const length = Math.min(pageStep, start);
      start -= length;
      const bytes = await bytesAt(file, start, length);
      const isLast = after.length === 0;
      const found = start === 0 ? -1 : bytes.subarray(0, isLast ? -1 : undefined).indexOf(lineBreak);
      after = [bytes.subarray(found + 1), ...after];
      if (found === -1 && start > 0) continue;
      const first = start + found + 1;
      return { lines: [...placedLines(Buffer.concat(after), first, uselessWhenLong)], start: first };
    }
    return { lines: [], start: 0 };
  });
}

export function linesAfter(path: string, point: Point, uselessWhenLong: readonly Useless[]): Promise<LinesOn | null> {
  return withPoint(path, point, async (file, size) => {
    const { bytes, hasMore } = await completeLines(file, point.offset, size, pageStep);
    return { lines: [...placedLines(bytes, point.offset, uselessWhenLong)], end: point.offset + bytes.length, hasMore };
  });
}
