import { constants } from "node:fs";
import { type FileHandle, lstat, open, readlink, realpath } from "node:fs/promises";
import type { FileProblem, Files, FileSizes, FileStarts, ReadFile, SizedFile, StartOfFile } from "../../core/ports/files.ts";
import { isInside } from "../../core/ports/folders.ts";

const codeOf = (error: unknown) => (error instanceof Error && "code" in error ? error.code : null);
const missing: readonly unknown[] = ["ENOENT", "ENOTDIR"];

const mostReadings = 2;
const longestWait = 10_000;
const startLength = 16;

const isMac = process.platform === "darwin";
// O_NOFOLLOW looks only at the last part of the path. On macOS, O_NOFOLLOW_ANY refuses a link in any part, and can't be used with the other. Node has no name for it.
const withoutLinks = isMac ? 0x20000000 : constants.O_NOFOLLOW;

class Problem<Kind extends string = FileProblem> extends Error {
  readonly kind: Kind;
  constructor(kind: Kind) {
    super(kind);
    this.kind = kind;
  }
}

async function orProblem<Value>(work: Promise<Value>, problemOf: (code: unknown) => FileProblem): Promise<Value> {
  return work.catch((error: unknown) => {
    throw new Problem(problemOf(codeOf(error)));
  });
}

const missingOr = (kind: FileProblem) => (code: unknown) => (missing.includes(code) ? kind : "unreadable");

async function bytesOf(file: FileHandle, longestOf: (start: Uint8Array) => number): Promise<Uint8Array> {
  const start = Buffer.alloc(startLength);
  const { bytesRead } = await file.read(start, 0, startLength, 0);
  const longest = longestOf(start.subarray(0, bytesRead));
  // One byte more tells a file that is too large, also one that grows while it is read.
  const bytes = Buffer.alloc(longest + 1);
  let length = 0;
  while (length <= longest) {
    const part = await file.read(bytes, length, bytes.length - length, length);
    if (part.bytesRead === 0) return bytes.subarray(0, length);
    length += part.bytesRead;
  }
  throw new Problem("tooLarge");
}

async function startOf(file: FileHandle, length: number): Promise<Uint8Array> {
  const bytes = Buffer.alloc(length);
  return bytes.subarray(0, (await file.read(bytes, 0, length, 0)).bytesRead);
}

async function openIn<Value>(folder: string, path: string, onChecked: () => void, refusalOf: (realPath: string) => string | null, use: (file: FileHandle, size: number) => Promise<Value>): Promise<{ readonly path: string; readonly value: Value }> {
  if ((await orProblem(realpath(folder), missingOr("folderGone"))) !== folder) throw new Problem("folderGone");
  const real = await orProblem(realpath(path), missingOr("notFound"));
  if (!isInside(real, folder)) throw new Problem("notInFolder");
  const refusal = refusalOf(real);
  if (refusal !== null) throw new Problem(refusal);
  const seen = await orProblem(lstat(real, { bigint: true }), missingOr("changed"));
  if (!seen.isFile()) throw new Problem("notAFile");
  onChecked();
  const file = await orProblem(open(real, constants.O_RDONLY | constants.O_NONBLOCK | withoutLinks), (code) => (code === "ELOOP" ? "changed" : missingOr("changed")(code)));
  try {
    const opened = await file.stat({ bigint: true });
    if (opened.dev !== seen.dev || opened.ino !== seen.ino) throw new Problem("changed");
    // Linux has no O_NOFOLLOW_ANY, but it tells the real path of what is already open.
    if (!isMac && (await readlink(`/proc/self/fd/${file.fd}`)) !== real) throw new Problem("changed");
    return { path: real, value: await use(file, Number(opened.size)) };
  } finally {
    await file.close();
  }
}

async function readIn(folder: string, path: string, longestOf: (start: Uint8Array) => number, onChecked: () => void, refusalOf: (realPath: string) => string | null): Promise<{ readonly path: string; readonly bytes: Uint8Array }> {
  const { path: real, value } = await openIn(folder, path, onChecked, refusalOf, (file) => bytesOf(file, longestOf));
  return { path: real, bytes: value };
}

export type FilesOptions = {
  readonly waitAtMost?: number;
  // A test changes the file here, between the check and the opening.
  readonly onChecked?: () => void;
  readonly read?: typeof readIn;
};

export function createFiles({ waitAtMost = longestWait, onChecked = () => undefined, read = readIn }: FilesOptions = {}): Files & FileSizes & FileStarts {
  const waiting = new Set<() => void>();
  let readings = 0;

  function begin(): void {
    waiting.forEach((start) => {
      if (readings >= mostReadings) return;
      waiting.delete(start);
      start();
    });
  }

  // Waits for one of the places, and gives up after the longest wait.
  function queued<Refusal extends string, Done>(work: () => Promise<Done>): Promise<Done | { readonly kind: FileProblem | Refusal }> {
    const { promise, resolve } = Promise.withResolvers<Done | { readonly kind: FileProblem | Refusal }>();
    const start = () => {
      readings += 1;
      void work()
        .then(resolve, (error: unknown) => resolve({ kind: error instanceof Problem ? (error as Problem<FileProblem | Refusal>).kind : "unreadable" }))
        .finally(() => {
          // A reading of a slow disk can't be cancelled, so it keeps its place until it ends.
          readings -= 1;
          begin();
        });
    };
    const timer = setTimeout(() => resolve({ kind: waiting.delete(start) ? "busy" : "unreadable" }), waitAtMost);
    waiting.add(start);
    begin();
    return promise.finally(() => clearTimeout(timer));
  }

  return {
    read: <Refusal extends string = never>(folder: string, path: string, longestOf: (start: Uint8Array) => number, refusalOf: (realPath: string) => Refusal | null = () => null) =>
      queued<Refusal, ReadFile<Refusal>>(async () => ({ kind: "read", ...(await read(folder, path, longestOf, onChecked, refusalOf)) })),
    start: <Refusal extends string = never>(folder: string, path: string, length: number, refusalOf: (realPath: string) => Refusal | null) =>
      queued<Refusal, StartOfFile<Refusal>>(async () => {
        const { path: real, value } = await openIn(folder, path, onChecked, refusalOf, (file) => startOf(file, length));
        return { kind: "started", path: real, start: value };
      }),
    size: (folder, path) => queued<never, SizedFile>(async () => ({ kind: "sized", bytes: (await openIn(folder, path, onChecked, () => null, async (_file, size) => size)).value })),
  };
}
