import type { ConversationAnswer, ConversationEntry } from "../../contract/conversation.ts";

export type Position = { readonly before: string } | { readonly after: string } | null;
export type Read =
  | { readonly kind: "done"; readonly answer: ConversationAnswer }
  | { readonly kind: "refused"; readonly message: string }
  | { readonly kind: "noAnswer" };
export type ReadPart = (bot: number, position: Position) => Promise<Read>;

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
const unsettled: readonly string[] = ["waiting", "sending", "arrived", "unconfirmed"];
const noAnswer = "The server didn't answer. What is below can be old.";

const isUnsettled = (entry: ConversationEntry) => "state" in entry && unsettled.includes(entry.state);

const empty = (bot: number): Conversation => ({ bot, entries: [], older: null, newer: null, isLoaded: false, startedAgain: false, replacements: 0, problem: "" });

function joined(earlier: readonly ConversationEntry[], later: readonly ConversationEntry[]): readonly ConversationEntry[] {
  const repeated = new Set(later.map(({ id }) => id));
  return [...earlier.filter(({ id }) => !repeated.has(id)), ...later];
}

export type ConversationModel = ReturnType<typeof createConversationModel>;

export function createConversationModel(read: ReadPart, box: <Value>(value: Value) => Box<Value>) {
  const conversation = box<Conversation | null>(null);
  let shown = 0;
  let isReadingNewer = false;
  let isReadingOlder = false;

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

  async function poll(): Promise<void> {
    if (isReadingNewer) return;
    const current = shown;
    isReadingNewer = true;
    if (conversation.value?.entries.some(isUnsettled)) await readStates();
    if (current === shown) await readNewer();
    if (current === shown) isReadingNewer = false;
  }

  return {
    conversation,
    poll,

    show: (bot: number | null): Promise<void> => {
      if (conversation.value?.bot === bot) return Promise.resolve();
      shown += 1;
      isReadingNewer = false;
      isReadingOlder = false;
      conversation.value = bot === null ? null : empty(bot);
      return poll();
    },

    readOlder: async (): Promise<void> => {
      const before = conversation.value;
      if (!before || before.older === null || isReadingOlder) return;
      const current = shown;
      isReadingOlder = true;
      const sent = await read(before.bot, { before: before.older });
      const now = conversation.value;
      if (current !== shown || !now) return;
      isReadingOlder = false;
      if (now.older !== before.older) return;
      if (sent.kind !== "done") return change({ problem: sent.kind === "refused" ? sent.message : noAnswer });
      if (sent.answer.startsAgain) return replaced(sent.answer);
      change({ entries: joined(sent.answer.entries, now.entries), older: sent.answer.older, problem: "" });
    },
  };
}
