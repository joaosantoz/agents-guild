import type { RoomView } from "../../contract/rooms.ts";

type Room = Pick<RoomView, "id" | "lastMessage"> & Partial<Pick<RoomView, "lastThreadMessage">>;

const keyOf = (room: number) => `agents-guild.room-seen.${room}`;

// A message in a thread also marks its room. Seeing the room takes its mark out, and each thread keeps its own.
const newest = ({ lastMessage, lastThreadMessage = 0 }: Room): number => Math.max(lastMessage, lastThreadMessage);

export const isNew = (room: Room, storage: Pick<Storage, "getItem">): boolean => newest(room) > (Number(storage.getItem(keyOf(room.id))) || 0);

export function see(room: Room, storage: Pick<Storage, "getItem" | "setItem">): void {
  if (isNew(room, storage)) storage.setItem(keyOf(room.id), String(newest(room)));
}

type Thread = { readonly first: number; readonly lastMessage: number };

const threadKeyOf = (first: number) => `agents-guild.thread-seen.${first}`;

export const isThreadNew = ({ first, lastMessage }: Thread, storage: Pick<Storage, "getItem">): boolean => lastMessage > (Number(storage.getItem(threadKeyOf(first))) || 0);

export function seeThread(thread: Thread, storage: Pick<Storage, "getItem" | "setItem">): void {
  if (isThreadNew(thread, storage)) storage.setItem(threadKeyOf(thread.first), String(thread.lastMessage));
}

export type Sight = { readonly isShown: boolean; readonly isVisible: boolean; readonly isInThread?: boolean };

export function seeShown(room: Room | null, { isShown, isVisible, isInThread = false }: Sight, storage: Pick<Storage, "getItem" | "setItem">): boolean {
  if (!room || !isShown || !isVisible) return false;
  // An open thread covers its room, so a message of the room that wasn't seen keeps the mark.
  if (isInThread && isNew({ id: room.id, lastMessage: room.lastMessage }, storage)) return false;
  see(room, storage);
  return true;
}
