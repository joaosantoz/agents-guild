import type { RoomCallsAnswer, RoomMessageAnswer, RoomMessageRequest, RoomMessagesAnswer, RoomMessageView, RoomView } from "../../contract/rooms.ts";
import type { Place as Around } from "./model.ts";
import type { RoomRequests, Sent } from "./requests.ts";

// Where the messages of a panel are: in the room, or in the thread of its message `id`.
export type TalkPlace = {
  readonly kind: "room" | "thread";
  readonly id: number;
  readonly messages: (id: number, around: Around) => Promise<Sent<RoomMessagesAnswer>>;
  readonly calls: (text: string) => Promise<Sent<RoomCallsAnswer>>;
  readonly send: (message: RoomMessageRequest) => Promise<Sent<RoomMessageAnswer>>;
};

export function placeOfRoom(room: number, requests: RoomRequests): TalkPlace {
  return { kind: "room", id: room, messages: requests.messages, calls: (text) => requests.calls(room, text), send: (message) => requests.send(room, message) };
}

type Told = { readonly onFirst: (first: RoomMessageView) => void; readonly onGone: () => void };

// Each reading of a thread brings its first message again, with the calls that it has now.
export function placeOfThread(first: number, requests: RoomRequests, { onFirst, onGone }: Told): TalkPlace {
  return {
    kind: "thread",
    id: first,
    messages: async (id, around) => {
      const sent = await requests.threadMessages(id, around);
      if (sent.kind === "done") onFirst(sent.answer.first);
      else if (sent.code === "message_not_found") onGone();
      return sent;
    },
    calls: (text) => requests.threadCalls(first, text),
    send: (message) => requests.sendInThread(first, message),
  };
}

type Busy = Pick<RoomView, "openCalls" | "turns">;
const quiet: Busy = { openCalls: [], turns: [] };

export const busyIn = (room: RoomView, thread: number | null): Busy => (thread === null ? room : (room.openThreads.find(({ first }) => first === thread) ?? quiet));
