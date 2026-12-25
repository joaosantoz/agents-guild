import type { RoomView } from "../../contract/rooms.ts";

type Room = Pick<RoomView, "id" | "lastMessage">;

const keyOf = (room: number) => `agents-guild.room-seen.${room}`;

export const isNew = ({ id, lastMessage }: Room, storage: Pick<Storage, "getItem">): boolean => lastMessage > (Number(storage.getItem(keyOf(id))) || 0);

export function see({ id, lastMessage }: Room, storage: Pick<Storage, "getItem" | "setItem">): void {
  if (isNew({ id, lastMessage }, storage)) storage.setItem(keyOf(id), String(lastMessage));
}

export type Sight = { readonly isActive: boolean; readonly isShown: boolean; readonly isVisible: boolean };

export function seeShown(room: Room | null, { isActive, isShown, isVisible }: Sight, storage: Pick<Storage, "getItem" | "setItem">): boolean {
  if (!room || !isActive || !isShown || !isVisible) return false;
  see(room, storage);
  return true;
}

export type Tab = "chats" | "rooms";

const tabKey = "agents-guild.tab";

export const storedTab = (storage: Pick<Storage, "getItem">): Tab => (storage.getItem(tabKey) === "rooms" ? "rooms" : "chats");

export const saveTab = (tab: Tab, storage: Pick<Storage, "setItem">): void => storage.setItem(tabKey, tab);
