import type { RoomMessagesAnswer, RoomMessageView } from "../../contract/rooms.ts";

export type Place = { readonly before: number } | { readonly after: number } | null;
export type Read = { readonly kind: "done"; readonly answer: RoomMessagesAnswer } | { readonly kind: "refused"; readonly message: string };
export type ReadMessages = (room: number, place: Place) => Promise<Read>;

export type History = {
  readonly room: number;
  readonly messages: readonly RoomMessageView[];
  readonly hasOlder: boolean;
  readonly hasNewer: boolean;
  readonly isLoaded: boolean;
  readonly problem: string;
};

export type Finding = "shown" | "gone" | "notRead" | "replaced";

export type Box<Value> = { value: Value };

const unsettled: readonly (string | null)[] = ["waiting", "sending", "arrived", "unconfirmed"];
const isOpen = ({ calls }: RoomMessageView) => calls.some(({ state }) => unsettled.includes(state));

function merged(shown: readonly RoomMessageView[], read: readonly RoomMessageView[]): readonly RoomMessageView[] {
  const byId = new Map([...shown, ...read].map((message) => [message.id, message]));
  return [...byId.values()].toSorted((one, other) => one.id - other.id);
}

export function readFrom(messages: readonly RoomMessageView[], openCalls: readonly { readonly message: number }[]): number {
  const called = new Set(openCalls.map(({ message }) => message));
  const changing = messages.find((message) => isOpen(message) || called.has(message.id));
  const last = messages.at(-1);
  if (changing) return changing.id - 1;
  return last ? last.id : 0;
}

export type RoomModel = ReturnType<typeof createRoomModel>;

export function createRoomModel(read: ReadMessages, box: <Value>(value: Value) => Box<Value>) {
  const history = box<History | null>(null);
  let shown = 0;
  let openCalls: readonly { readonly message: number }[] = [];
  let isReading = false;
  let isAskedAgain = false;
  let isReadingOlder = false;
  let isReadingNewer = false;
  let refreshes = 0;
  let isAllAsked = false;

  function change(changes: Partial<History>): void {
    if (history.value) history.value = { ...history.value, ...changes };
  }

  // A message that is already shown can get a thread, or one more reply in it, and the state doesn't say which one.
  const startOf = (messages: readonly RoomMessageView[]): number => (isAllAsked ? (messages[0]?.id ?? 1) - 1 : readFrom(messages, openCalls));

  async function readNewest(room: number, current: number): Promise<void> {
    const sent = await read(room, null);
    if (current !== shown) return;
    if (sent.kind !== "done") return change({ problem: sent.message });
    change({ messages: sent.answer.messages, hasOlder: sent.answer.hasMore, hasNewer: false, isLoaded: true, problem: "" });
  }

  async function readChanges(room: number, current: number): Promise<void> {
    let after = startOf(history.value?.messages ?? []);
    const wasAll = isAllAsked;
    isAllAsked = false;
    for (;;) {
      const sent = await read(room, { after });
      if (current !== shown || !history.value) return;
      if (sent.kind !== "done") {
        isAllAsked ||= wasAll;
        return change({ problem: sent.message });
      }
      const { messages, hasMore } = sent.answer;
      change({ messages: merged(history.value.messages, messages), problem: "" });
      const last = messages.at(-1);
      if (!hasMore || !last) return;
      after = last.id;
    }
  }

  async function readShown(room: number, current: number): Promise<void> {
    const before = history.value?.messages ?? [];
    let after = startOf(before);
    const wasAll = isAllAsked;
    isAllAsked = false;
    while (after < (before.at(-1)?.id ?? 0)) {
      const sent = await read(room, { after });
      if (current !== shown || !history.value) return;
      if (sent.kind !== "done") {
        isAllAsked ||= wasAll;
        return change({ problem: sent.message });
      }
      const last = history.value.messages.at(-1)?.id ?? 0;
      change({ messages: merged(history.value.messages, sent.answer.messages.filter(({ id }) => id <= last)), problem: "" });
      const next = sent.answer.messages.at(-1)?.id;
      if (!wasAll || !next) return;
      after = next;
    }
  }

  function readNext(now: History, current: number): Promise<void> {
    if (!now.isLoaded) return readNewest(now.room, current);
    return now.hasNewer ? readShown(now.room, current) : readChanges(now.room, current);
  }

  async function readRoom(): Promise<void> {
    if (isReading) {
      isAskedAgain = true;
      return;
    }
    const current = shown;
    isReading = true;
    for (;;) {
      isAskedAgain = false;
      if (history.value) await readNext(history.value, current);
      if (current !== shown) return;
      if (!isAskedAgain) break;
    }
    isReading = false;
  }

  function begin(room: number | null): number {
    isAllAsked = false;
    shown += 1;
    isReading = false;
    isReadingOlder = false;
    isReadingNewer = false;
    history.value = room === null ? null : { room, messages: [], hasOlder: false, hasNewer: false, isLoaded: false, problem: "" };
    return shown;
  }

  async function readAround(room: number, message: number): Promise<Finding> {
    const current = begin(room);
    isReading = true;
    const [before, after] = await Promise.all([read(room, { before: message }), read(room, { after: message - 1 })]);
    if (current !== shown) return "replaced";
    isReading = false;
    if (before.kind !== "done" || after.kind !== "done") {
      await readRoom();
      return "notRead";
    }
    if (after.answer.messages[0]?.id !== message) {
      await readRoom();
      return "gone";
    }
    change({ messages: [...before.answer.messages, ...after.answer.messages], hasOlder: before.answer.hasMore, hasNewer: after.answer.hasMore, isLoaded: true });
    if (isAskedAgain) await readRoom();
    return current === shown ? "shown" : "replaced";
  }

  return {
    history,

    find: (room: number, message: number): Promise<Finding> => {
      const isThere = history.value?.room === room && history.value.messages.some(({ id }) => id === message);
      return isThere ? Promise.resolve("shown") : readAround(room, message);
    },

    showNewest: (): Promise<void> => {
      if (!history.value?.hasNewer) return Promise.resolve();
      begin(history.value.room);
      return readRoom();
    },

    readNewer: async (): Promise<void> => {
      const before = history.value;
      const last = before?.messages.at(-1);
      if (!before?.hasNewer || !last || isReadingNewer) return;
      const [current, known] = [shown, refreshes];
      isReadingNewer = true;
      const sent = await read(before.room, { after: last.id });
      if (current !== shown || !history.value) return;
      isReadingNewer = false;
      if (sent.kind !== "done") return change({ problem: sent.message });
      change({ messages: merged(history.value.messages, sent.answer.messages), hasNewer: sent.answer.hasMore, problem: "" });
      if (known !== refreshes) await readRoom();
    },

    refresh: (calls: readonly { readonly message: number }[], hasThreadsChanged = false): Promise<void> => {
      isAllAsked ||= hasThreadsChanged;
      openCalls = calls;
      refreshes += 1;
      return readRoom();
    },

    show: (room: number | null): Promise<void> => {
      if ((history.value?.room ?? null) === room) return Promise.resolve();
      openCalls = [];
      begin(room);
      return readRoom();
    },

    readOlder: async (): Promise<void> => {
      const before = history.value;
      const first = before?.messages[0];
      if (!before?.hasOlder || !first || isReadingOlder) return;
      const current = shown;
      isReadingOlder = true;
      const sent = await read(before.room, { before: first.id });
      if (current !== shown || !history.value) return;
      isReadingOlder = false;
      if (sent.kind !== "done") return change({ problem: sent.message });
      change({ messages: merged(history.value.messages, sent.answer.messages), hasOlder: sent.answer.hasMore, problem: "" });
    },
  };
}
