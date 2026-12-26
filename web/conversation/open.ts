import type { Target } from "./target.ts";

export type SavedText = { readonly text: string; readonly note: string };
type ChosenBot = { readonly kind: "bot"; readonly id: number; readonly target: Target | null; readonly saved: SavedText | null; readonly isToWrite: boolean; readonly isToTerminal?: boolean; readonly isToAnswer?: boolean };
// `thread` is the first message of the thread that is open in the place of the room, and `from` the one of the thread that was left.
type ChosenRoom = { readonly kind: "room"; readonly id: number; readonly thread?: number | null; readonly from?: number; readonly message: number | null; readonly isToWrite: boolean };
export type Opened = (ChosenBot | ChosenRoom) & { readonly opening: number };
export type OpenedBotConversation = Extract<Opened, { readonly kind: "bot" }>;
export type OpenedRoom = Extract<Opened, { readonly kind: "room" }>;

type Known = { readonly projects: readonly { readonly id: number }[]; readonly bots: readonly { readonly id: number; readonly project: number }[]; readonly rooms: readonly { readonly id: number; readonly project: number }[] };
type Named = Pick<Opened, "kind" | "id"> & { readonly thread?: number | null };

const keyOf = (team: string) => `agents-guild.open.${team}`;

const isSame = (one: Named | null, other: Named | null): boolean => one?.kind === other?.kind && one?.id === other?.id && (one?.thread ?? null) === (other?.thread ?? null);

// The opening counts the changes from one conversation to another, so the same one opened twice keeps what it shows.
export function openedAgain(before: Opened | null, next: ChosenBot | ChosenRoom): Opened {
  return { ...next, opening: (before?.opening ?? 0) + (isSame(before, next) ? 0 : 1) };
}

// For a tab without a place in its address. A thread isn't saved, so its room opens.
export function saveOpened(team: string, { kind, id }: Named, storage: Pick<Storage, "setItem">): void {
  storage.setItem(keyOf(team), `${kind} ${id}`);
}

export function savedOpened(team: string, storage: Pick<Storage, "getItem">): Named | null {
  const [, kind, id] = /^(bot|room) (\d+)$/.exec(storage.getItem(keyOf(team)) ?? "") ?? [];
  return kind === "bot" || kind === "room" ? { kind, id: Number(id) } : null;
}

export const existsIn = ({ bots, rooms }: Known, named: Named | null): boolean => (named?.kind === "room" ? rooms : bots).some(({ id }) => id === named?.id);

// The first bot in the order of the list, and without a bot, the first room of the first project that has one.
export function firstOf({ projects, bots, rooms }: Known): Named | null {
  const inOrder = <One extends { readonly project: number }>(all: readonly One[]): readonly One[] => projects.flatMap(({ id }) => all.filter((one) => one.project === id));
  const [bot] = inOrder(bots);
  if (bot) return { kind: "bot", id: bot.id };
  const [room] = inOrder(rooms);
  return room ? { kind: "room", id: room.id } : null;
}
