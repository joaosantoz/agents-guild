import type { RoomCallView, RoomMessageView } from "../../contract/rooms.ts";
import { dayText } from "../list/time.ts";
import { authorName, callLine, type CallLine } from "./text.ts";

type Called = { readonly call: RoomCallView; readonly line: CallLine };
export type RoomLine = { readonly message: RoomMessageView; readonly by: "bot" | "user" | "app"; readonly name: string; readonly day: string | null; readonly isSameWriter: boolean; readonly calm: readonly Called[]; readonly troubled: readonly Called[] };

const troubles: readonly RoomCallView["state"][] = ["failed", "interrupted", "unconfirmed"];
const isTroubled = ({ state, delivery }: RoomCallView): boolean => delivery === null || troubles.includes(state);

const writerOf = ({ author }: RoomMessageView): string => (author.kind === "bot" ? `bot ${author.bot} ${author.name}` : author.kind);

// The calls and the thread of a message are between it and the next one, so the next one begins a new group.
export function roomLines(messages: readonly RoomMessageView[], now: number, limits: ReadonlyMap<number, string> = new Map()): readonly RoomLine[] {
  return messages.map((message, index) => {
    const before = messages[index - 1];
    const day = dayText(message.atMilliseconds, now);
    const isNewDay = !before || dayText(before.atMilliseconds, now) !== day;
    const calls = message.calls.map((call) => ({ call, line: callLine(call, limits.get(call.delivery ?? 0)) }));
    return {
      message,
      by: message.author.kind,
      name: authorName(message),
      day: isNewDay ? day : null,
      isSameWriter: !isNewDay && !message.isContinuation && !before.calls.length && !before.thread && writerOf(before) === writerOf(message),
      calm: calls.filter(({ call }) => !isTroubled(call)),
      troubled: calls.filter(({ call }) => isTroubled(call)),
    };
  });
}
