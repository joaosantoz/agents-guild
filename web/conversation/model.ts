import { type ConversationAnswer, type ConversationEntry, mostSentAsked, type SentStatesAnswer } from "../../contract/conversation.ts";
import { keepSameList } from "../same.ts";
import { hasTarget, type Target } from "./target.ts";

export type Position = { readonly before: string } | { readonly after: string } | null;
export type Read =
  | { readonly kind: "done"; readonly answer: ConversationAnswer }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "noAnswer" };
export type ReadPart = (bot: number, position: Position) => Promise<Read>;
export type ReadSent = (bot: number, messages: readonly number[]) => Promise<SentStatesAnswer["sent"] | null>;
// A text that changes when a delivery to one of these bots changes.
export type QueuesOf = (bots: readonly number[]) => string;

export type Conversation = {
  readonly bot: number;
  readonly entries: readonly ConversationEntry[];
  readonly older: string | null;
  readonly newer: string | null;
  readonly isLoaded: boolean;
  readonly startedAgain: boolean;
  readonly replacements: number;
  readonly problem: string;
};

export type Box<Value> = { value: Value };

const partsInARow = 4;
export const mostPartsBack = 10;
const unsettled: readonly string[] = ["waiting", "sending", "arrived", "unconfirmed"];
const noAnswer = "The server didn't answer. What is below can be old.";

type SentEntry = Extract<ConversationEntry, { readonly kind: "sent" }>;

const isUnsettled = (entry: ConversationEntry) => "state" in entry && unsettled.includes(entry.state);
// Only a cancelled one can be sent again as the same message.
const isSentUnsettled = (entry: ConversationEntry): entry is SentEntry => entry.kind === "sent" && entry.to.some(({ state }) => state === "cancelled" || unsettled.includes(state));

// An entry without a change stays the same one, so the page draws only what changed.
function withStates(entry: ConversationEntry, fresh: ReadonlyMap<number, SentEntry["to"]>): ConversationEntry {
  const to = entry.kind === "sent" ? fresh.get(entry.message) : undefined;
  return entry.kind === "sent" && to && JSON.stringify(to) !== JSON.stringify(entry.to) ? { ...entry, to } : entry;
}

// The line of an answered permission stays until the next message. What the bot sends to other bots isn't one for the user.
export const lastMessageAtOf = (entries: readonly ConversationEntry[]): number => entries.findLast(({ kind }) => kind !== "step" && kind !== "ended" && kind !== "sent" && kind !== "answered")?.atMilliseconds ?? 0;

const empty = (bot: number): Conversation => ({ bot, entries: [], older: null, newer: null, isLoaded: false, startedAgain: false, replacements: 0, problem: "" });

function joined(earlier: readonly ConversationEntry[], later: readonly ConversationEntry[]): readonly ConversationEntry[] {
  if (!later.length) return earlier;
  const repeated = new Set(later.map(({ id }) => id));
  const before = earlier.filter(({ id }) => !repeated.has(id));
  const earliest = later.reduce((least, { atMilliseconds }) => Math.min(least, atMilliseconds), Infinity);
  const mixed = before.findIndex(({ atMilliseconds }) => atMilliseconds > earliest);
  if (mixed === -1) return [...before, ...later];
  // The server can save what a bot sent before the agent writes the entry that comes first.
  const end = later.reduce((all, entry) => {
    const place = all.findIndex((other) => (entry.kind === "sent" || other.kind === "sent") && other.atMilliseconds > entry.atMilliseconds);
    return place === -1 ? [...all, entry] : all.toSpliced(place, 0, entry);
  }, before.slice(mixed));
  return [...before.slice(0, mixed), ...end];
}

export type ConversationModel = ReturnType<typeof createConversationModel>;

export function createConversationModel(read: ReadPart, readSent: ReadSent, queuesOf: QueuesOf, box: <Value>(value: Value) => Box<Value>) {
  const conversation = box<Conversation | null>(null);
  let shown = 0;
  let sentMark: string | null = null;
  // The entries that left the last part before their end, by their ids. One that no part has isn't looked for again.
  let left: ReadonlySet<string> = new Set();
  let lost: ReadonlySet<string> = new Set();
  let leftMark: string | null = null;
  let returns = 0;
  let newerReading: Promise<void> | null = null;
  let olderReading: Promise<void> | null = null;

  function change(changes: Partial<Conversation>): void {
    if (conversation.value) conversation.value = { ...conversation.value, ...changes };
  }

  function replaced(answer: ConversationAnswer): void {
    const { entries, older, newer } = answer;
    const replacements = (conversation.value?.replacements ?? 0) + (answer.startsAgain ? 1 : 0);
    change({ entries, older, newer, isLoaded: true, problem: "", startedAgain: answer.startsAgain, replacements });
  }

  async function readNewer(): Promise<void> {
    const current = shown;
    for (let part = 0; part < partsInARow; part += 1) {
      const before = conversation.value;
      if (!before) return;
      const sent = await read(before.bot, before.newer === null ? null : { after: before.newer });
      const now = conversation.value;
      if (current !== shown || !now) return;
      if (now.newer !== before.newer) return;
      if (sent.kind !== "done") return change({ isLoaded: true, problem: sent.kind === "refused" ? sent.message : noAnswer });
      const { answer } = sent;
      if (before.newer === null || answer.startsAgain) replaced(answer);
      else change({ entries: joined(now.entries, answer.entries), newer: answer.newer, problem: "" });
      if (!answer.hasNewer) return;
    }
  }

  function freshen({ entries }: Conversation, found: readonly ConversationEntry[]): void {
    const fresh = new Map(found.map((entry) => [entry.id, entry]));
    change({ entries: keepSameList(entries, entries.map((entry) => (isUnsettled(entry) ? (fresh.get(entry.id) ?? entry) : entry))) });
  }

  async function readStates(): Promise<void> {
    const current = shown;
    const before = conversation.value;
    if (!before) return;
    const sent = await read(before.bot, null);
    const now = conversation.value;
    if (current !== shown || !now || sent.kind !== "done") return;
    freshen(now, sent.answer.entries);
    const inPart = new Set(sent.answer.entries.map(({ id }) => id));
    left = new Set([...left, ...before.entries.filter((entry) => isUnsettled(entry) && !inPart.has(entry.id)).map(({ id }) => id)]);
  }

  // A long turn takes its message out of the last part. The parts before are read only when the queue of the bot says that something changed.
  async function readLeftStates(): Promise<void> {
    const current = shown;
    const back = returns;
    const before = conversation.value;
    const wanted = new Set(before?.entries.filter((entry) => isUnsettled(entry) && left.has(entry.id) && !lost.has(entry.id)).map(({ id }) => id));
    const mark = JSON.stringify([[...wanted], queuesOf(before ? [before.bot] : [])]);
    if (!before || !wanted.size || mark === leftMark) return;
    for (let position: Position = null; wanted.size; ) {
      const sent: Read = await read(before.bot, position);
      const now = conversation.value;
      if (current !== shown || !now || sent.kind !== "done" || (position && sent.answer.startsAgain)) return;
      freshen(now, sent.answer.entries);
      sent.answer.entries.forEach(({ id }) => wanted.delete(id));
      if (sent.answer.older === null) break;
      position = { before: sent.answer.older };
    }
    lost = new Set([...lost, ...wanted]);
    if (back === returns) leftMark = mark;
  }

  // A message can wait for days for a bot that is off, long after it left the last part. The state of the team says when a receiver changed, so nothing is asked before that.
  async function readSentStates(): Promise<void> {
    const current = shown;
    const back = returns;
    const before = conversation.value;
    const open = before?.entries.filter(isSentUnsettled) ?? [];
    const numbers = open.map(({ message }) => message);
    const mark = JSON.stringify([numbers, queuesOf([...new Set(open.flatMap(({ to }) => to.map(({ bot }) => bot)))])]);
    if (!before || !open.length || mark === sentMark) return;
    for (let first = 0; first < numbers.length; first += mostSentAsked) {
      const sent = await readSent(before.bot, numbers.slice(first, first + mostSentAsked));
      const now = conversation.value;
      if (current !== shown || !now || !sent) return;
      const fresh = new Map(sent.map(({ message, to }) => [message, to]));
      const entries = now.entries.map((entry) => withStates(entry, fresh));
      if (entries.some((entry, index) => entry !== now.entries[index])) change({ entries });
    }
    if (back === returns) sentMark = mark;
  }

  async function pollOnce(): Promise<void> {
    const current = shown;
    if (conversation.value?.entries.some((entry) => isUnsettled(entry) && !left.has(entry.id))) await readStates();
    if (current === shown && conversation.value?.entries.some((entry) => isUnsettled(entry) && left.has(entry.id))) await readLeftStates();
    if (current === shown && conversation.value?.entries.some(isSentUnsettled)) await readSentStates();
    if (current === shown) await readNewer();
    if (current === shown) newerReading = null;
  }

  function poll(): Promise<void> {
    newerReading ??= pollOnce();
    return newerReading;
  }

  async function readBefore(before: Conversation, position: string): Promise<void> {
    const current = shown;
    const sent = await read(before.bot, { before: position });
    const now = conversation.value;
    if (current !== shown || !now) return;
    olderReading = null;
    if (now.older !== position) return;
    if (sent.kind !== "done") return change({ problem: sent.kind === "refused" ? sent.message : noAnswer });
    if (sent.answer.startsAgain) return replaced(sent.answer);
    change({ entries: joined(sent.answer.entries, now.entries), older: sent.answer.older, problem: "" });
  }

  function readOlder(): Promise<void> {
    const before = conversation.value;
    if (!before || before.older === null) return Promise.resolve();
    olderReading ??= readBefore(before, before.older);
    return olderReading;
  }

  return {
    conversation,
    poll,

    // Nothing is read while nobody looks. A message can enter a queue and leave it in that time, and the queue is the same as before.
    lookAgain: (): void => {
      returns += 1;
      sentMark = null;
      leftMark = null;
    },

    show: (bot: number | null): Promise<void> => {
      if (conversation.value?.bot === bot) return Promise.resolve();
      shown += 1;
      newerReading = null;
      olderReading = null;
      left = new Set();
      lost = new Set();
      leftMark = null;
      conversation.value = bot === null ? null : empty(bot);
      return poll();
    },

    readOlder,

    find: async (target: Target): Promise<boolean> => {
      const current = shown;
      await poll();
      for (let part = 0; part < mostPartsBack; part += 1) {
        const before = conversation.value;
        if (current !== shown || !before) return false;
        if (hasTarget(before.entries, target)) return true;
        await readOlder();
        if (current !== shown || conversation.value?.older === before.older) return false;
      }
      return hasTarget(conversation.value?.entries ?? [], target);
    },
  };
}
