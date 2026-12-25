import type { SQLOutputValue } from "node:sqlite";

// A thread is a row of `room` with a parent. What shows a room to someone uses the parent of a thread.
export const shownRoom = "coalesce(room.parent, room.id)";
export const shownRoomName = "coalesce((select parent.name from room as parent where parent.id = room.parent), room.name)";

// The number of the first message is what the page calls a thread by. Outside a thread there is none.
export const threadOf = ({ thread }: Readonly<Record<string, SQLOutputValue>>): { readonly thread?: number } => (typeof thread === "number" ? { thread } : {});

export const withThreads = (room: string): string => `(select id from room where id = ${room} or parent = ${room})`;

// No room can have this name, because it begins with a space. So the names of the rooms stay free.
export const nameOfThread = (first: number): string => ` ${first}`;
