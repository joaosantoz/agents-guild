import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { type Conversations, type Entry, type Found, marksIn, type Reading } from "../../core/ports/conversations.ts";
import { type Message, type Node, readDatabase, type Session, type Snapshot } from "./database.ts";

type Call = { readonly id: string; readonly name: string };
type Part = { readonly node: Node; readonly message: Message };

const longestText = 1024 * 1024;
export const longestScan = 64 * longestText;
const start = "start";

const isMissing = (error: unknown) => error instanceof Error && "code" in error && error.code === "ENOENT";

async function foldersOf(folder: string): Promise<readonly string[]> {
  const real = await realpath(folder).catch((error: unknown) => {
    if (isMissing(error)) return folder;
    throw error;
  });
  return [...new Set([folder, real])];
}

function callsOf(text: string | null): readonly Call[] {
  const calls: unknown = JSON.parse(text ?? "[]");
  if (!Array.isArray(calls)) return [];
  return calls.map((call) => ({ id: String(call?.id ?? ""), name: String(call?.function?.name ?? call?.name ?? "") }));
}

function nodeAt(position: string | null): number | null {
  if (position === null || position === start) return null;
  const [, id] = /^after:(-?\d+)$/.exec(position) ?? [];
  if (id === undefined) throw new Error("The position of the conversation isn't valid");
  return Number(id);
}

function receivedIn({ node, message }: Part): string | null {
  return message.role === "user" && message.isTyped && message.text && !node.isSummary ? message.text : null;
}

function entriesOf(part: Part, titles: ReadonlyMap<string, string>): readonly Entry[] {
  const { id: number, atMilliseconds, isSummary } = part.node;
  const id = String(number);
  const received = receivedIn(part);
  if (received !== null) return [{ kind: "received", id, atMilliseconds, text: received }];
  if (part.message.role !== "assistant" || isSummary) return [];
  const calls = callsOf(part.message.calls);
  const reply: readonly Entry[] = part.message.text ? [{ kind: "reply", id, atMilliseconds, text: part.message.text }] : [];
  const steps = calls.map((call, index): Entry => ({ kind: "step", id: `${id}/${index}`, atMilliseconds, title: titles.get(call.id) || call.name }));
  const ending: readonly Entry[] = calls.length ? [] : [{ kind: "ended", id: `${id}/end`, atMilliseconds, how: "complete", reason: null, isTemporary: false }];
  return [...reply, ...steps, ...ending];
}

async function partsFrom(snapshot: Snapshot, nodes: readonly Node[], scanLimit: number): Promise<readonly (Part | null)[]> {
  const parts: (Part | null)[] = [];
  let scanned = 0;
  let length = 0;
  for (const node of nodes) {
    scanned += node.bytes;
    if (parts.length && scanned > scanLimit) break;
    const message = snapshot.message(node);
    const size = message?.text.length ?? 0;
    if (size && length && length + size > longestText) break;
    length += size;
    parts.push(message && { node, message });
    await snapshot.pause();
  }
  return parts;
}

async function readFrom(snapshot: Snapshot, session: Session, position: string | null, scanLimit: number): Promise<Reading> {
  const last = nodeAt(position);
  const chain = await snapshot.chain(session);
  const index = chain.findIndex(({ id }) => id === last);
  const nodes = chain.slice(index + 1);
  const read = await partsFrom(snapshot, nodes, scanLimit);
  const parts = read.filter((part) => part !== null);
  const calls = parts.flatMap(({ message }) => callsOf(message.calls).map(({ id }) => id));
  const titles = calls.length ? snapshot.titles(session, calls) : new Map<string, string>();
  const reached = chain[index + read.length];
  return { entries: parts.flatMap((part) => entriesOf(part, titles)), position: reached ? `after:${reached.id}` : start, startsAgain: last !== null && index < 0, hasMore: read.length < nodes.length };
}

async function arrivalOf(snapshot: Snapshot, session: Session, mark: string): Promise<Omit<Found, "conversation"> | null> {
  const chain = await snapshot.chain(session);
  for (let index = chain.length - 1; index >= 0; index -= 1) {
    const node = chain[index];
    const message = node && snapshot.mentions(node, mark) ? snapshot.message(node) : null;
    if (node && message && marksIn(receivedIn({ node, message }) ?? "").includes(mark)) return { position: index ? `after:${chain[index - 1]?.id}` : start, arrivedAtMilliseconds: node.atMilliseconds };
    await snapshot.pause();
  }
  return null;
}

export function createDevinConversations(home: string, scanLimit = longestScan): Conversations {
  const path = join(home, ".local", "share", "devin", "cli", "sessions.db");

  return {
    exists: async (folder, conversation) => {
      const folders = await foldersOf(folder);
      return readDatabase(path, async (snapshot) => snapshot.sessions(folders).some(({ id }) => id === conversation)).catch((error: unknown) => {
        if (isMissing(error)) return false;
        throw error;
      });
    },
    find: async (folder, mark, sinceMilliseconds) => {
      const folders = await foldersOf(folder);
      return readDatabase(path, async (snapshot) => {
        const since = Math.floor(sinceMilliseconds / 1000) * 1000;
        for (const session of snapshot.sessions(folders).filter(({ changedAtMilliseconds }) => changedAtMilliseconds >= since)) {
          const arrival = await arrivalOf(snapshot, session, mark);
          if (arrival) return { conversation: session.id, ...arrival };
        }
        return null;
      }).catch((error: unknown) => {
        if (isMissing(error)) return null;
        throw error;
      });
    },
    read: async (folder, conversation, position) => {
      const folders = await foldersOf(folder);
      return readDatabase(path, async (snapshot) => {
        const session = snapshot.sessions(folders).find(({ id }) => id === conversation);
        if (!session) throw new Error("The conversation isn't in the database of Devin");
        return readFrom(snapshot, session, position, scanLimit);
      });
    },
  };
}
