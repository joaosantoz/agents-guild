import { randomUUID } from "node:crypto";
import type { RoomStore } from "../server/core/ports/rooms.ts";

export const writeInRoom = (rooms: RoomStore, room: number, text: string, nowMilliseconds = 2) => rooms.saveMessage({ room, text, request: randomUUID(), expected: rooms.callsIn(room, text)?.bots ?? [] }, nowMilliseconds);
