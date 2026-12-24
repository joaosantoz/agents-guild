import type { NewUserMessage, RoomStore, SavedUserMessage } from "../ports/rooms.ts";
import { problemWithReply } from "./quote-text.ts";
import { problemWithText } from "./text.ts";

export type RoomMessages = Pick<RoomStore, "callsIn"> & {
  readonly callAgain: (delivery: number) => ReturnType<RoomStore["callAgain"]>;
  readonly callOverLimit: (message: number, bot: number) => ReturnType<RoomStore["callOverLimit"]>;
  readonly save: (message: NewUserMessage) => SavedUserMessage | { readonly kind: "textRefused"; readonly problem: string };
};

export function createRoomMessages(rooms: Pick<RoomStore, "callsIn" | "saveMessage" | "callAgain" | "callOverLimit">, now: () => number): RoomMessages {
  return {
    callsIn: rooms.callsIn,
    callAgain: (delivery) => rooms.callAgain(delivery, now()),
    callOverLimit: (message, bot) => rooms.callOverLimit(message, bot, now()),
    save: (message) => {
      const problem = problemWithText(message.text) ?? (message.quoted ? problemWithReply(message.text) : null);
      return problem ? { kind: "textRefused", problem } : rooms.saveMessage({ ...message, text: message.text.toWellFormed() }, now());
    },
  };
}
