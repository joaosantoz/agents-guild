import { type ConversationAnswer, type ConversationEntry, mostSentAsked, type SentStatesAnswer } from "../../contract/conversation.ts";

import { hasTarget, type Target } from "./target.ts";

export type Position = { readonly before: string } | { readonly after: string } | null;
export type Read =
  | { readonly kind: "done"; readonly answer: ConversationAnswer }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "noAnswer" };
export type ReadPart = (bot: number, position: Position) => Promise<Read>;
export type ReadSent = (bot: number, messages: readonly number[]) => Promise<SentStatesAnswer["sent"] | null>;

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

const isUnsettled = (entry: ConversationEntry) => "state" in entry && unsettled.includes(entry.state);
const isSentUnsettled = (entry: ConversationEntry) => entry.kind === "sent" && entry.to.some(({ state }) => unsettled.includes(state));

const empty = (bot: number): Conversation => ({ bot, entries: [], older: null, newer: null, isLoaded: false, startedAgain: false, replacements: 0, problem: "" });

function joined(earlier: readonly ConversationEntry[], later: readonly ConversationEntry[]): readonly ConversationEntry[] {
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

export function createConversationModel(read: ReadPart, readSent: ReadSent, box: <Value>(value: Value) => Box<Value>) {
  const conversation = box<Conversation | null>(null);
  let shown = 0;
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

  async function readStates(): Promise<void> {
    const current = shown;
    const before = conversation.value;
    if (!before) return;
    const sent = await read(before.bot, null);
    const now = conversation.value;
    if (current !== shown || !now || sent.kind !== "done") return;
    const fresh = new Map(sent.answer.entries.map((entry) => [entry.id, entry]));
    change({ entries: now.entries.map((entry) => (isUnsettled(entry) ? (fresh.get(entry.id) ?? entry) : entry)) });
  }

  // A message can wait for days for a bot that is off, long after it left the last part, so only the states are asked for.
  async function readSentStates(): Promise<void> {
    const current = shown;
    const before = conversation.value;
    const waiting = before?.entries.flatMap((entry) => (entry.kind === "sent" && isSentUnsettled(entry) ? [entry.message] : [])) ?? [];
    if (!before) return;
    const sent = await readSent(before.bot, waiting.slice(-mostSentAsked));
    const now = conversation.value;
    if (current !== shown || !now || !sent) return;
    const fresh = new Map(sent.map(({ message, to }) => [message, to]));
    change({ entries: now.entries.map((entry) => (entry.kind === "sent" ? { ...entry, to: fresh.get(entry.message) ?? entry.to } : entry)) });
  }

  async function pollOnce(): Promise<void> {
    const current = shown;
    if (conversation.value?.entries.some(isUnsettled)) await readStates();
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

    show: (bot: number | null): Promise<void> => {
      if (conversation.value?.bot === bot) return Promise.resolve();
      shown += 1;
      newerReading = null;
      olderReading = null;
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
