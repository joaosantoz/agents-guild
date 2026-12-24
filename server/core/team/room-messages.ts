import type { NewUserMessage, RoomStore, SavedUserMessage } from "../ports/rooms.ts";
import { problemWithText } from "./text.ts";

export type RoomMessages = Pick<RoomStore, "callsIn" | "callAgain" | "callOverLimit"> & {
  readonly save: (message: NewUserMessage) => SavedUserMessage | { readonly kind: "textRefused"; readonly problem: string };
};

export function createRoomMessages(rooms: Pick<RoomStore, "callsIn" | "saveMessage" | "callAgain" | "callOverLimit">, now: () => number, onChange: () => void = () => undefined): RoomMessages {
  const telling = <Given extends readonly unknown[], Value>(action: (...given: Given) => Value) => (...given: Given): Value => {
    const result = action(...given);
    onChange();
    return result;
  };

  return {
    callsIn: rooms.callsIn,
    callAgain: telling(rooms.callAgain),
    callOverLimit: telling(rooms.callOverLimit),
    save: telling((message) => {
      const problem = problemWithText(message.text);
      return problem ? { kind: "textRefused", problem } : rooms.saveMessage({ ...message, text: message.text.toWellFormed() }, now());
    }),
  };
}
