import type { RoomView } from "../../contract/rooms.ts";
import type { BotView } from "../../contract/team.ts";

type Project = { readonly id: number; readonly name: string };
export type Group = { readonly project: Project; readonly rooms: readonly RoomView[]; readonly bots: readonly BotView[] };

export const groupsOf = (projects: readonly Project[], rooms: readonly RoomView[], bots: readonly BotView[]): readonly Group[] =>
  projects.map((project) => ({ project, rooms: rooms.filter((room) => room.project === project.id), bots: bots.filter((bot) => bot.project === project.id) }));

const foldedKey = "agents-guild.folded";
const closedKey = "agents-guild.list-closed";

export function storedFolded(storage: Pick<Storage, "getItem">): ReadonlySet<number> {
  return new Set((storage.getItem(foldedKey) ?? "").split(" ").map(Number).filter(Boolean));
}

export const saveFolded = (folded: ReadonlySet<number>, storage: Pick<Storage, "setItem">): void => storage.setItem(foldedKey, [...folded].join(" "));

export const isStoredClosed = (storage: Pick<Storage, "getItem">): boolean => storage.getItem(closedKey) === "yes";

export const saveClosed = (isClosed: boolean, storage: Pick<Storage, "setItem">): void => storage.setItem(closedKey, isClosed ? "yes" : "no");

export type Side = "profile" | "terminal" | "file" | null;

const narrow = 760;

export const isNarrow = (width: number): boolean => width <= narrow;

// Below these widths there is no space for three parts, so the list closes by itself. A narrow window always has it closed.
export function closesByItself(width: number, side: Side): boolean {
  if (isNarrow(width)) return true;
  return ((side === "terminal" || side === "file") && width <= 1100) || (side === "profile" && width <= 1040);
}
