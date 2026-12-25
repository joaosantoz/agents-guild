import type { RoomView } from "../../contract/rooms.ts";

type Room = Pick<RoomView, "id" | "lastMessage">;

const keyOf = (room: number) => `agents-guild.room-seen.${room}`;

export const isNew = ({ id, lastMessage }: Room, storage: Pick<Storage, "getItem">): boolean => lastMessage > (Number(storage.getItem(keyOf(id))) || 0);

export function see({ id, lastMessage }: Room, storage: Pick<Storage, "getItem" | "setItem">): void {
  if (isNew({ id, lastMessage }, storage)) storage.setItem(keyOf(id), String(lastMessage));
}

export type Sight = { readonly isShown: boolean; readonly isVisible: boolean };

export function seeShown(room: Room | null, { isShown, isVisible }: Sight, storage: Pick<Storage, "getItem" | "setItem">): boolean {
  if (!room || !isShown || !isVisible) return false;
  see(room, storage);
  return true;
}
