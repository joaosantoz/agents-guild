import { type ConversationAnswer, type ConversationEntry, mostSentAsked, type SentStatesAnswer } from "../../contract/conversation.ts";
import { keepSameList } from "../same.ts";
import { entryOf, isWholeIn, type Target } from "./target.ts";

export type Position = { readonly before: string } | { readonly after: string } | { readonly around: string; readonly what: Target["what"] } | { readonly sent: string } | null;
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
  // The end isn't here: this is the part around an old message, and it goes on only when the user reads it.
  readonly hasNewer: boolean;
  // Counts the parts that took the place of another one, and `found` is the message for which the last one was read.
  readonly part: number;
  readonly found: string | null;
  // The side that couldn't be read. It isn't tried again by itself.
  readonly failed: Side | null;
  readonly isLoaded: boolean;
  readonly startedAgain: boolean;
  readonly replacements: number;
  readonly problem: string;
};

export type Side = "older" | "newer";
export type Finding = { readonly kind: "there"; readonly entry: string } | { readonly kind: "missing" | "failed" | "replaced" };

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

const empty = (bot: number): Conversation => ({ bot, entries: [], older: null, newer: null, hasNewer: false, part: 0, found: null, failed: null, isLoaded: false, startedAgain: false, replacements: 0, problem: "" });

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

const placeOf = ({ delivery, what, message }: Target): Position => {
  if (message !== undefined) return { sent: String(message) };
  return delivery === null ? null : { around: String(delivery), what };
};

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
  let laterReading: Promise<void> | null = null;
  // The last choice of a message or of the end. Until its part comes, a conversation that shows nothing doesn't show its end.
  let asked = 0;
  let isAwaited = false;

  function change(changes: Partial<Conversation>): void {
    if (conversation.value) conversation.value = { ...conversation.value, ...changes };
  }

  function replaced(answer: ConversationAnswer): void {
    const { entries, older, newer } = answer;
    const replacements = (conversation.value?.replacements ?? 0) + (answer.startsAgain ? 1 : 0);
    change({ entries, older, newer, hasNewer: false, failed: null, isLoaded: true, problem: "", startedAgain: answer.startsAgain, replacements });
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
    if (current === shown && !conversation.value?.hasNewer) await readNewer();
  }

  function poll(): Promise<void> {
    if (isAwaited && !conversation.value?.isLoaded) return Promise.resolve();
    if (newerReading) return newerReading;
    // It can end without a wait, so it is forgotten only after it was kept.
    const reading: Promise<void> = pollOnce().finally(() => {
      if (newerReading === reading) newerReading = null;
    });
    newerReading = reading;
    return reading;
  }

  async function readBefore(before: Conversation, position: string): Promise<void> {
    const current = shown;
    const sent = await read(before.bot, { before: position });
    const now = conversation.value;
    if (current !== shown || !now) return;
    olderReading = null;
    if (now.older !== position) return;
    if (sent.kind !== "done") return change({ failed: "older" });
    if (sent.answer.startsAgain) return replaced(sent.answer);
    change({ entries: joined(sent.answer.entries, now.entries), older: sent.answer.older, failed: null, problem: "" });
  }

  function readOlder(): Promise<void> {
    const before = conversation.value;
    if (!before || before.older === null) return Promise.resolve();
    olderReading ??= readBefore(before, before.older);
    return olderReading;
  }

  async function readAfter(before: Conversation, position: string): Promise<void> {
    const current = shown;
    const sent = await read(before.bot, { after: position });
    const now = conversation.value;
    if (current !== shown || !now) return;
    laterReading = null;
    if (now.newer !== position) return;
    if (sent.kind !== "done") return change({ failed: "newer" });
    if (sent.answer.startsAgain) return replaced(sent.answer);
    const { entries, newer, hasNewer } = sent.answer;
    change({ entries: joined(now.entries, entries), newer, hasNewer, failed: null, problem: "" });
  }

  function readLater(): Promise<void> {
    const before = conversation.value;
    if (!before?.hasNewer || before.newer === null) return Promise.resolve();
    laterReading ??= readAfter(before, before.newer);
    return laterReading;
  }

  // What was being read is of the part that leaves.
  function begin(): void {
    shown += 1;
    newerReading = null;
    olderReading = null;
    laterReading = null;
    left = new Set();
    lost = new Set();
    leftMark = null;
    sentMark = null;
  }

  // Each choice cancels the one before from its start, also one that reads nothing. Null is a choice that was cancelled.
  async function choose<Result>(work: (isNewest: () => boolean) => Promise<Result>): Promise<Result | null> {
    asked += 1;
    const current = asked;
    const isNewest = () => current === asked;
    isAwaited = true;
    const result = await work(isNewest);
    if (!isNewest()) return null;
    isAwaited = !conversation.value?.isLoaded;
    return result;
  }

  // What is on the screen stays until the other part comes.
  async function take(position: Position, isNewest: () => boolean): Promise<"taken" | "failed" | "replaced"> {
    const before = conversation.value;
    if (!before) return "replaced";
    if (!before.isLoaded) begin();
    const sent = await read(before.bot, position);
    if (!isNewest()) return "replaced";
    if (sent.kind !== "done") return "failed";
    begin();
    const { entries, older, newer, hasNewer, found = null } = sent.answer;
    change({ entries, older, newer, hasNewer, found, failed: null, isLoaded: true, startedAgain: false, problem: "", part: (conversation.value?.part ?? 0) + 1 });
    return "taken";
  }

  function hereOf(target: Target): Finding | null {
    const { entries = [], hasNewer = false } = conversation.value ?? {};
    const entry = isWholeIn(entries, target, hasNewer) ? entryOf(entries, target) : null;
    return entry === null ? null : { kind: "there", entry };
  }

  // The server finds a message by its delivery, and nobody knows the one of this message.
  async function findBack(target: Target, isNewest: () => boolean): Promise<Finding> {
    for (let part = 0; part < mostPartsBack; part += 1) {
      const before = conversation.value;
      const here = hereOf(target);
      if (here) return here;
      await readOlder();
      if (!isNewest()) return { kind: "replaced" };
      if (conversation.value?.older === before?.older) return { kind: "missing" };
    }
    return hereOf(target) ?? { kind: "missing" };
  }

  async function findNow(target: Target, isNewest: () => boolean): Promise<Finding> {
    if (conversation.value?.isLoaded && !conversation.value.hasNewer) await poll();
    if (!isNewest()) return { kind: "replaced" };
    const here = hereOf(target);
    if (here) return here;
    const taken = await take(placeOf(target), isNewest);
    if (taken !== "taken") return { kind: taken };
    const found = conversation.value?.found;
    if (found) return { kind: "there", entry: found };
    return target.delivery === null ? findBack(target, isNewest) : (hereOf(target) ?? { kind: "missing" });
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

    // One that opens at a message reads nothing before the part of that message.
    show: (bot: number | null, isAtMessage = false): Promise<void> => {
      if (conversation.value?.bot === bot) return Promise.resolve();
      begin();
      asked += 1;
      isAwaited = isAtMessage;
      conversation.value = bot === null ? null : empty(bot);
      return poll();
    },

    readOlder,
    readLater,

    // The end isn't on the screen, or another part is on its way to take its place.
    isAway: (): boolean => isAwaited || Boolean(conversation.value?.hasNewer),

    toEnd: async () => (await choose((isNewest) => take(null, isNewest))) ?? "replaced",
    find: async (target: Target): Promise<Finding> => (await choose((isNewest) => findNow(target, isNewest))) ?? { kind: "replaced" },
  };
}
