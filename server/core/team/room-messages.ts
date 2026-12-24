import type { NewUserMessage, RoomStore, SavedUserMessage } from "../ports/rooms.ts";
import { problemWithText } from "./text.ts";

export type RoomMessages = Pick<RoomStore, "callsIn" | "callAgain" | "callOverLimit"> & {
  readonly save: (message: NewUserMessage) => SavedUserMessage | { readonly kind: "textRefused"; readonly problem: string };
};

export function createRoomMessages(rooms: Pick<RoomStore, "callsIn" | "saveMessage" | "callAgain" | "callOverLimit">, now: () => number): RoomMessages {
  return {
    callsIn: rooms.callsIn,
    callAgain: rooms.callAgain,
    callOverLimit: rooms.callOverLimit,
    save: (message) => {
      const problem = problemWithText(message.text);
      return problem ? { kind: "textRefused", problem } : rooms.saveMessage({ ...message, text: message.text.toWellFormed() }, now());
    },
  };
}
