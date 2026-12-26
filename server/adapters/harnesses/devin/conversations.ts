import { realpath } from "node:fs/promises";
import { join } from "node:path";
import { charactersOf, type Conversations, type Direction, type Entry, firstArrived, type Found, marksIn, type Page, type PageLimits, pageLimits, type Reading, type Sought } from "../../../core/ports/conversations.ts";
import { type Message, type Node, readDatabase, type Session, type Snapshot } from "./database.ts";

type Call = { readonly id: string; readonly name: string };
type Part = { readonly node: Node; readonly message: Message };

const longestText = 1024 * 1024;
const longestScan = 64 * longestText;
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

async function partsFrom(snapshot: Snapshot, nodes: readonly Node[]): Promise<readonly (Part | null)[]> {
  const parts: (Part | null)[] = [];
  let scanned = 0;
  let length = 0;
  for (const node of nodes) {
    scanned += node.bytes;
    if (parts.length && scanned > longestScan) break;
    const message = snapshot.message(node);
    const size = message?.text.length ?? 0;
    if (size && length && length + size > longestText) break;
    length += size;
    parts.push(message && { node, message });
    await snapshot.pause();
  }
  return parts;
}

function entriesIn(snapshot: Snapshot, session: Session, parts: readonly Part[]): readonly Entry[] {
  const calls = parts.flatMap(({ message }) => callsOf(message.calls).map(({ id }) => id));
  const titles = calls.length ? snapshot.titles(session, calls) : new Map<string, string>();
  return parts.flatMap((part) => entriesOf(part, titles));
}

async function readFrom(snapshot: Snapshot, session: Session, position: string | null): Promise<Reading> {
  const last = nodeAt(position);
  const chain = await snapshot.chain(session);
  const index = chain.findIndex(({ id }) => id === last);
  const nodes = chain.slice(index + 1);
  const read = await partsFrom(snapshot, nodes);
  const parts = read.filter((part) => part !== null);
  const reached = chain[index + read.length];
  return { entries: entriesIn(snapshot, session, parts), position: reached ? `after:${reached.id}` : start, startsAgain: last !== null && index < 0, hasMore: read.length < nodes.length };
}

const placeAfter = (node: Node | undefined) => (node ? `after:${node.id}:${node.atMilliseconds}` : start);

function indexAt(position: string | null, chain: readonly Node[]): number | null {
  if (position === null) return null;
  if (position === start) return -1;
  const index = chain.findIndex((node) => placeAfter(node) === position);
  return index === -1 ? null : index;
}

async function partsThatFit(snapshot: Snapshot, nodes: readonly Node[], limits: PageLimits): Promise<readonly (Part | null)[]> {
  const parts: (Part | null)[] = [];
  let scanned = 0;
  let characters = 0;
  for (const node of nodes) {
    scanned += node.bytes;
    if (parts.length && scanned > limits.scanned) break;
    const message = snapshot.message(node);
    const size = message ? charactersOf(entriesOf({ node, message }, new Map())) : 0;
    if (size && characters && characters + size > limits.characters) break;
    characters += size;
    parts.push(message && { node, message });
    await snapshot.pause();
  }
  return parts;
}

async function pageFrom(snapshot: Snapshot, session: Session, position: string | null, direction: Direction, limits: PageLimits = pageLimits): Promise<Page> {
  const chain = await snapshot.chain(session);
  const known = indexAt(position, chain);
  const isOn = known !== null && direction === "on";
  const from = (known ?? chain.length - 1) + 1;
  const read = await partsThatFit(snapshot, isOn ? chain.slice(from) : chain.slice(0, from).toReversed(), limits);
  const parts = (isOn ? read : read.toReversed()).filter((part) => part !== null);
  const [first, last] = isOn ? [from, from + read.length] : [from - read.length, from];
  return { entries: entriesIn(snapshot, session, parts), older: first > 0 ? placeAfter(chain[first - 1]) : null, newer: placeAfter(chain[last - 1]), hasNewer: last < chain.length, startsAgain: position !== null && known === null };
}

async function indexOfMark(snapshot: Snapshot, chain: readonly Node[], mark: string): Promise<number> {
  for (const [index, node] of chain.entries()) {
    const message = snapshot.mentions(node, mark) ? snapshot.message(node) : null;
    if (message && marksIn(receivedIn({ node, message }) ?? "").includes(mark)) return index;
    await snapshot.pause();
  }
  return -1;
}

async function arrivalOf(snapshot: Snapshot, session: Session, mark: string): Promise<Omit<Found, "conversation"> | null> {
  const chain = await snapshot.chain(session);
  const index = await indexOfMark(snapshot, chain, mark);
  const node = chain[index];
  return node ? { position: index ? `after:${chain[index - 1]?.id}` : start, arrivedAtMilliseconds: node.atMilliseconds } : null;
}

async function positionIn(snapshot: Snapshot, session: Session, sought: Sought): Promise<string | null> {
  const chain = await snapshot.chain(session);
  if ("mark" in sought) {
    const index = await indexOfMark(snapshot, chain, sought.mark);
    return index === -1 ? null : placeAfter(chain[index - 1]);
  }
  const index = chain.findIndex(({ atMilliseconds }) => atMilliseconds >= sought.atMilliseconds);
  return placeAfter(chain[(index === -1 ? chain.length : index) - 1]);
}

export function createDevinConversations(home: string): Conversations {
  const path = join(home, ".local", "share", "devin", "cli", "sessions.db");
  const inSession = async <Result>(folder: string, conversation: string, use: (snapshot: Snapshot, session: Session) => Promise<Result>) => {
    const folders = await foldersOf(folder);
    return readDatabase(path, async (snapshot) => {
      const session = snapshot.sessions(folders).find(({ id }) => id === conversation);
      if (!session) throw new Error("The conversation isn't in the database of Devin");
      return use(snapshot, session);
    });
  };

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
        const found: Found[] = [];
        for (const session of snapshot.sessions(folders).filter(({ changedAtMilliseconds }) => changedAtMilliseconds >= since)) {
          const arrival = await arrivalOf(snapshot, session, mark);
          if (arrival) found.push({ conversation: session.id, ...arrival });
        }
        return firstArrived(found);
      }).catch((error: unknown) => {
        if (isMissing(error)) return null;
        throw error;
      });
    },
    read: (folder, conversation, position) => inSession(folder, conversation, (snapshot, session) => readFrom(snapshot, session, position)),
    readPage: (folder, conversation, position, direction, limits) => inSession(folder, conversation, (snapshot, session) => pageFrom(snapshot, session, position, direction, limits)),
    positionOf: (folder, conversation, sought) => inSession(folder, conversation, (snapshot, session) => positionIn(snapshot, session, sought)),
  };
}
