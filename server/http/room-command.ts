import type { RoomAction } from "../../contract/room-command.ts";

const isId = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;

export function roomActionOf({ kind, room, text, after }: Readonly<Record<string, unknown>>): RoomAction | null {
  if (kind === "listRooms") return { kind };
  const isWriting = kind === "writeInRoom" && typeof room === "string" && typeof text === "string" && (after === null || isId(after));
  return isWriting ? { kind, room, text, after } : null;
}
