import type { RoomMessagesAnswer, RoomMessageView } from "../../contract/rooms.ts";

export type Place = { readonly before: number } | { readonly after: number } | null;
export type Read = { readonly kind: "done"; readonly answer: RoomMessagesAnswer } | { readonly kind: "refused"; readonly message: string };
export type ReadMessages = (room: number, place: Place) => Promise<Read>;

export type History = {
  readonly room: number;
  readonly messages: readonly RoomMessageView[];
  readonly hasOlder: boolean;
  readonly isLoaded: boolean;
  readonly problem: string;
};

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

  function change(changes: Partial<History>): void {
    if (history.value) history.value = { ...history.value, ...changes };
  }

  async function readNewest(room: number, current: number): Promise<void> {
    const sent = await read(room, null);
    if (current !== shown) return;
    if (sent.kind !== "done") return change({ problem: sent.message });
    change({ messages: sent.answer.messages, hasOlder: sent.answer.hasMore, isLoaded: true, problem: "" });
  }

  async function readChanges(room: number, current: number): Promise<void> {
    let after = readFrom(history.value?.messages ?? [], openCalls);
    for (;;) {
      const sent = await read(room, { after });
      if (current !== shown || !history.value) return;
      if (sent.kind !== "done") return change({ problem: sent.message });
      const { messages, hasMore } = sent.answer;
      change({ messages: merged(history.value.messages, messages), problem: "" });
      const last = messages.at(-1);
      if (!hasMore || !last) return;
      after = last.id;
    }
  }

  async function readWhileAsked(current: number): Promise<void> {
    isAskedAgain = false;
    const now = history.value;
    if (!now) return;
    await (now.isLoaded ? readChanges(now.room, current) : readNewest(now.room, current));
    if (current === shown && isAskedAgain) await readWhileAsked(current);
  }

  async function readRoom(): Promise<void> {
    if (isReading) {
      isAskedAgain = true;
      return;
    }
    const current = shown;
    isReading = true;
    await readWhileAsked(current);
    if (current === shown) isReading = false;
  }

  return {
    history,

    refresh: (calls: readonly { readonly message: number }[]): Promise<void> => {
      openCalls = calls;
      return readRoom();
    },

    show: (room: number | null): Promise<void> => {
      if ((history.value?.room ?? null) === room) return Promise.resolve();
      shown += 1;
      openCalls = [];
      isReading = false;
      isReadingOlder = false;
      history.value = room === null ? null : { room, messages: [], hasOlder: false, isLoaded: false, problem: "" };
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
