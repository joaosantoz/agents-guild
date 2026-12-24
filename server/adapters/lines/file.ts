import { type FileHandle, open } from "node:fs/promises";

const lineBreak = 10;
const step = 1024 * 1024;
const longLine = step / 16;

export type Line = { readonly text: string; readonly start: number };

type Bytes = { readonly bytes: Buffer; readonly hasMore: boolean };

export type Part = {
  readonly lines: Iterable<string>;
  readonly end: number;
  readonly startsAgain: boolean;
  readonly hasMore: boolean;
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

function* linesIn(bytes: Buffer, uselessWhenLong: readonly string[]): Iterable<string> {
  let from = 0;
  for (let end = bytes.indexOf(lineBreak); end !== -1; end = bytes.indexOf(lineBreak, from)) {
    const line = bytes.subarray(from, end);
    if (line.length < longLine || !uselessWhenLong.some((content) => line.includes(content))) yield line.toString("utf8");
    from = end + 1;
  }
}

async function completeLines(file: FileHandle, start: number, size: number): Promise<Bytes> {
  const first = await bytesAt(file, start, Math.min(step, size - start));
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

export function readLines(path: string, position: number, uselessWhenLong: readonly string[]): Promise<Part> {
  return withFile(path, async (file, size) => {
    const isBetweenLines = position === 0 || (await bytesAt(file, position - 1, 1))[0] === lineBreak;
    const start = isBetweenLines ? position : 0;
    const { bytes, hasMore } = await completeLines(file, start, size);
    return { lines: linesIn(bytes, uselessWhenLong), end: start + bytes.length, startsAgain: !isBetweenLines, hasMore };
  });
}

export function readFirstLine(path: string): Promise<string | null> {
  return withFile(path, async (file, size) => {
    const { bytes } = await completeLines(file, 0, Math.min(size, step));
    const end = bytes.indexOf(lineBreak);
    return end === -1 ? null : bytes.toString("utf8", 0, end);
  });
}

export function findLastLine(path: string, content: string, accepts: (text: string) => boolean): Promise<Line | null> {
  return withFile(path, async (file, size) => {
    let start = size;
    let isComplete = false;
    let after: readonly Buffer[] = [];
    const lineFrom = (first: Buffer, offset: number): Line | null => {
      if (!isComplete) return null;
      const bytes = after.length ? Buffer.concat([first, ...after]) : first;
      const text = bytes.includes(content) ? bytes.toString("utf8") : null;
      return text !== null && accepts(text) ? { text, start: offset } : null;
    };
    while (start > 0) {
      const length = Math.min(step, start);
      start -= length;
      const bytes = await bytesAt(file, start, length);
      let end = bytes.length;
      for (let found = bytes.lastIndexOf(lineBreak); found !== -1; found = end === 0 ? -1 : bytes.lastIndexOf(lineBreak, end - 1)) {
        const line = lineFrom(bytes.subarray(found + 1, end), start + found + 1);
        if (line) return line;
        isComplete = true;
        after = [];
        end = found;
      }
      after = isComplete ? [bytes.subarray(0, end), ...after] : [];
    }
    return lineFrom(Buffer.alloc(0), 0);
  });
}
