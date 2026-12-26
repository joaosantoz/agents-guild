import type { BotCopies, CopiedBot, CopiedFile } from "../ports/bot-copies.ts";
import type { FileProblem, Files, ReadFile } from "../ports/files.ts";
import type { Bot } from "../ports/store.ts";
import { checkEveryMilliseconds, dayOf, retryAfterMilliseconds } from "./daily-copy.ts";

export const copiedNames = ["AGENTS.md", "MEMORY.md"];
export const longestCopiedFile = 1_000_000;
const mostReadings = 3;

export type LeftOut = { readonly bot: number; readonly file: string; readonly reason: FileProblem };
export type BotFilesNotice = { readonly kind: "botFilesFailed"; readonly reason: string } | { readonly kind: "botFilesLeftOut"; readonly files: readonly LeftOut[] };

type CopiedPlace = Pick<Bot, "id" | "name" | "folder">;

const hasSameBytes = (one: Uint8Array, other: Uint8Array): boolean => one.length === other.length && one.every((byte, index) => byte === other[index]);

function isSame(one: ReadFile, other: ReadFile): boolean {
  return one.kind === "read" && other.kind === "read" ? hasSameBytes(one.bytes, other.bytes) : one.kind === other.kind;
}

// Two readings in a row with the same bytes tell that nobody was writing. If they differ, the file is read once more.
async function readSteady(files: Files, folder: string, name: string): Promise<CopiedFile> {
  const read = () => files.read(folder, `${folder}/${name}`, () => longestCopiedFile);
  let last = await read();
  for (let reading = 2; reading <= mostReadings; reading += 1) {
    const next = await read();
    if (isSame(last, next)) return next.kind === "read" ? { name, bytes: next.bytes } : { name, leftOut: next.kind };
    last = next;
  }
  return { name, leftOut: "changed" };
}

export async function readBotFiles(files: Files, bots: readonly CopiedPlace[]): Promise<readonly CopiedBot[]> {
  const copied: CopiedBot[] = [];
  for (const { id, name, folder } of bots) {
    const read: CopiedFile[] = [];
    // One at a time, so the page can read a file meanwhile.
    for (const file of copiedNames) read.push(await readSteady(files, folder, file));
    copied.push({ id, name, folder, files: read });
  }
  return copied;
}

// A bot without one of the files is common, so only the list of the copy says it.
const leftOutOf = (bots: readonly CopiedBot[]): readonly LeftOut[] =>
  bots.flatMap(({ id, files }) => files.flatMap((file) => ("leftOut" in file && file.leftOut !== "notFound" ? [{ bot: id, file: file.name, reason: file.leftOut }] : [])));

export type BotFilesOptions = {
  readonly bots: () => readonly CopiedPlace[];
  readonly files: Files;
  readonly copies: BotCopies;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly tell: (notice: BotFilesNotice) => void;
};

export function followBotFiles({ bots, files, copies, now, after, tell }: BotFilesOptions): { readonly look: () => void; readonly stop: () => void } {
  let nextTryAtMilliseconds = 0;
  let told: string | null = null;
  let isStopped = false;
  let isChecking = false;
  let cancel: (() => void) | null = null;

  const copy = async (day: string): Promise<BotFilesNotice | null> => {
    const read = await readBotFiles(files, bots());
    await copies.save(day, read);
    const leftOut = leftOutOf(read);
    return leftOut.length ? { kind: "botFilesLeftOut", files: leftOut } : null;
  };
  const copyIfMissing = async (nowMilliseconds: number): Promise<void> => {
    const day = dayOf(nowMilliseconds);
    if (nowMilliseconds < nextTryAtMilliseconds || copies.stateOf(day) !== "missing") return;
    const notice = await copy(day);
    const problem = notice && JSON.stringify(notice);
    if (notice && problem !== told) tell(notice);
    told = problem;
  };
  const check = async () => {
    isChecking = true;
    const nowMilliseconds = now();
    await copyIfMissing(nowMilliseconds).catch((error: unknown) => {
      nextTryAtMilliseconds = nowMilliseconds + retryAfterMilliseconds;
      if (told !== "failed") tell({ kind: "botFilesFailed", reason: error instanceof Error ? error.message : String(error) });
      told = "failed";
    });
    isChecking = false;
    if (!isStopped) cancel = after(checkEveryMilliseconds, () => void check());
  };

  void check();
  return {
    // For when the database of the day was just copied. A check that is running already sees it, or the next one does.
    look: () => {
      if (isChecking || isStopped) return;
      cancel?.();
      void check();
    },
    stop: () => {
      isStopped = true;
      cancel?.();
    },
  };
}
