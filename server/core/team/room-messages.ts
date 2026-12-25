import type { NewThreadMessage, NewUserMessage, RoomStore, SavedThreadMessage, SavedUserMessage } from "../ports/rooms.ts";
import { problemWithReply } from "./quote-text.ts";
import { problemWithText } from "./text.ts";

type TextRefused = { readonly kind: "textRefused"; readonly problem: string };

export type RoomMessages = Pick<RoomStore, "callsIn" | "callsInThread"> & {
  readonly callAgain: (delivery: number) => ReturnType<RoomStore["callAgain"]>;
  readonly callOverLimit: (message: number, bot: number) => ReturnType<RoomStore["callOverLimit"]>;
  readonly save: (message: NewUserMessage) => SavedUserMessage | TextRefused;
  readonly saveInThread: (message: NewThreadMessage) => SavedThreadMessage | TextRefused;
};

const problemWith = ({ text, quoted }: Pick<NewUserMessage, "text" | "quoted">): string | null => problemWithText(text) ?? (quoted ? problemWithReply(text) : null);

export function createRoomMessages(rooms: Pick<RoomStore, "callsIn" | "callsInThread" | "saveMessage" | "saveInThread" | "callAgain" | "callOverLimit">, now: () => number): RoomMessages {
  return {
    callsIn: rooms.callsIn,
    callsInThread: rooms.callsInThread,
    callAgain: (delivery) => rooms.callAgain(delivery, now()),
    callOverLimit: (message, bot) => rooms.callOverLimit(message, bot, now()),
    save: (message) => {
      const problem = problemWith(message);
      return problem ? { kind: "textRefused", problem } : rooms.saveMessage({ ...message, text: message.text.toWellFormed() }, now());
    },
    saveInThread: (message) => {
      const problem = problemWith(message);
      return problem ? { kind: "textRefused", problem } : rooms.saveInThread({ ...message, text: message.text.toWellFormed() }, now());
    },
  };
}
