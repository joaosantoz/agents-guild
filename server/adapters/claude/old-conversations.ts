import { constants } from "node:fs";
import { type FileHandle, lstat, open, readdir, readFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import type { OldConversation, OldConversations } from "../../core/ports/old-conversations.ts";
import { inOneLine } from "../../core/ports/one-line.ts";
import { fieldsOf, parsed, textOf } from "../lines/fields.ts";
import { timeIn } from "../lines/page.ts";
import { createPlaces, ending, unlessMissing } from "../lines/places.ts";
import { entriesOf } from "./conversations.ts";
import { placingOf } from "./places.ts";

const mostFiles = 50;
// A first message with a picture can be longer than 1 MB.
const lengths = [256 * 1024, 8 * 1024 * 1024];
const longestMark = 64 * 1024;
const lineBreak = 10;
const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const markName = /^([1-9]\d*)\.json$/;
// ps gives the start in whole seconds.
const roundingMilliseconds = 1000;

type Message = OldConversation["lastMessage"];
type Looked = { readonly kind: "found"; readonly conversation: OldConversation } | { readonly kind: "ofAnotherFolder" | "unreadable" };

async function bytesAt(file: FileHandle, start: number, length: number): Promise<Buffer> {
  const { bytesRead, buffer } = await file.read(Buffer.alloc(length), 0, length, start);
  return buffer.subarray(0, bytesRead);
}

function* linesOf(bytes: Buffer): Generator<string> {
  for (let start = 0; start < bytes.length; ) {
    const found = bytes.indexOf(lineBreak, start);
    const end = found === -1 ? bytes.length : found;
    yield bytes.toString("utf8", start, end);
    start = end + 1;
  }
}

function* linesBack(bytes: Buffer): Generator<Buffer> {
  for (let end = bytes.length; end > 0; ) {
    const start = bytes.lastIndexOf(lineBreak, end - 1) + 1;
    if (start < end) yield bytes.subarray(start, end);
    end = start - 1;
  }
}

// The agent can work in another folder later, so only the first one tells where the conversation began.
function firstFolderIn(head: Buffer): string | null {
  for (const line of linesOf(head)) {
    const folder = line.includes('"cwd"') ? textOf(parsed(line).cwd) : null;
    if (folder) return folder;
  }
  return null;
}

function messageIn(line: Buffer): Message {
  if (line.includes('"type":"tool_result"')) return null;
  const fields = parsed(line.toString("utf8"));
  const atMilliseconds = timeIn(fields);
  const said = entriesOf(fields, atMilliseconds ?? 0).findLast((entry) => entry.kind === "reply" || (entry.kind === "received" && !entry.isCommand));
  if (atMilliseconds === null || (said?.kind !== "reply" && said?.kind !== "received")) return null;
  const text = inOneLine(said.text);
  return text ? { author: said.kind === "reply" ? "bot" : "user", atMilliseconds, text } : null;
}

async function folderIn(file: FileHandle, size: number): Promise<string | null> {
  for (const longest of lengths) {
    const folder = firstFolderIn(await bytesAt(file, 0, Math.min(longest, size)));
    if (folder || size <= longest) return folder;
  }
  return null;
}

async function lastMessageIn(file: FileHandle, size: number): Promise<Message> {
  for (const longest of lengths) {
    const length = Math.min(longest, size);
    for (const line of linesBack(await bytesAt(file, size - length, length))) {
      const message = messageIn(line);
      if (message) return message;
    }
    if (length === size) return null;
  }
  return null;
}

async function isSameFolder(one: string, other: string): Promise<boolean> {
  return one === other || (await realpath(one).catch(() => null)) === other;
}

async function lookAt(path: string, id: string, folder: string): Promise<Looked> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const { size } = await file.stat();
    const began = await folderIn(file, size);
    if (began === null) return { kind: "unreadable" };
    if (!(await isSameFolder(began, folder))) return { kind: "ofAnotherFolder" };
    return { kind: "found", conversation: { id, lastMessage: await lastMessageIn(file, size) } };
  } finally {
    await file.close();
  }
}

async function filesIn(place: string) {
  if (!(await unlessMissing(lstat(place), null))?.isDirectory()) return [];
  const names = (await readdir(place)).filter((name) => name.endsWith(ending) && uuid.test(name.slice(0, -ending.length)));
  const files = await Promise.all(names.map(async (name) => ({ path: join(place, name), id: name.slice(0, -ending.length), found: await unlessMissing(lstat(join(place, name)), null) })));
  return files.flatMap(({ path, id, found }) => (found?.isFile() ? [{ path, id, changed: found.mtimeMs }] : [])).toSorted((one, other) => other.changed - one.changed);
}

const newestFirst = (one: OldConversation, other: OldConversation) => (other.lastMessage?.atMilliseconds ?? 0) - (one.lastMessage?.atMilliseconds ?? 0);

export function createClaudeOldConversations(home: string, startOf: (process: number) => Promise<number | null>): OldConversations {
  const { placeOf } = createPlaces(placingOf(home));
  const marks = join(home, ".claude", "sessions");

  async function markIn(name: string) {
    const path = join(marks, name);
    const found = await lstat(path);
    if (!found.isFile() || found.size > longestMark) return null;
    const { pid, sessionId, cwd, startedAt } = fieldsOf(parsed(await readFile(path, "utf8")));
    const isKnown = typeof pid === "number" && String(pid) === markName.exec(name)?.[1] && typeof startedAt === "number";
    return isKnown ? { process: pid, conversation: sessionId, folder: textOf(cwd) ?? "", startedAt } : null;
  }

  return {
    list: async (folder) => {
      const real = await realpath(folder);
      const files = await filesIn(await placeOf(folder));
      const looked: Looked[] = [];
      for (const { path, id } of files.slice(0, mostFiles)) looked.push(await lookAt(path, id, real).catch((): Looked => ({ kind: "unreadable" })));
      return {
        conversations: looked.flatMap((one) => (one.kind === "found" ? [one.conversation] : [])).toSorted(newestFirst),
        unreadable: looked.filter(({ kind }) => kind === "unreadable").length,
        hasMore: files.length > mostFiles,
      };
    },

    // The mark stays after a crash, and its number can then be of another program, which began after the mark.
    holderOf: async (conversation) => {
      const names = (await unlessMissing(readdir(marks), [])).filter((name) => markName.test(name));
      const found = await Promise.all(names.map((name) => markIn(name).catch(() => null)));
      for (const mark of found) {
        if (mark?.conversation !== conversation) continue;
        const start = await startOf(mark.process).catch(() => null);
        if (start !== null && start - roundingMilliseconds <= mark.startedAt) return { process: mark.process, folder: mark.folder };
      }
      return null;
    },
  };
}
