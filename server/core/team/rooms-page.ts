import type { RoomPlace, RoomsPageStore, RoomSummary, SavedRoomLine } from "../ports/rooms-page.ts";
import type { RoomTurnsStore } from "../ports/room-turns.ts";
import type { RoomStore } from "../ports/rooms.ts";
import { type RoomClock, type RoomTurn, turnsIn } from "./room-turns.ts";

export const mostLines = 50;
const mostCharacters = 512 * 1024;

type Rooms = Pick<RoomStore, "createRoom" | "renameRoom" | "removeRoom" | "addMember" | "removeMember">;

export type RoomPart = { readonly messages: readonly SavedRoomLine[]; readonly hasMore: boolean };

export type ThreadPart = RoomPart & { readonly first: SavedRoomLine };

type Thread = Omit<RoomSummary["openThreads"][number], "thread">;

export type RoomInState = Omit<RoomSummary, "openThreads"> & { readonly turns: readonly RoomTurn[]; readonly openThreads: readonly (Thread & { readonly turns: readonly RoomTurn[] })[] };

export type RoomsPage = {
  readonly summaries: () => readonly RoomInState[] | null;
  readonly part: (room: number, place: RoomPlace) => RoomPart | null;
  readonly threadPart: (first: number, place: RoomPlace) => ThreadPart | null;
  readonly create: (room: Parameters<Rooms["createRoom"]>[0]) => ReturnType<Rooms["createRoom"]>;
  readonly rename: Rooms["renameRoom"];
  readonly remove: (room: number) => ReturnType<Rooms["removeRoom"]>;
  readonly addMember: Rooms["addMember"];
  readonly removeMember: (room: number, bot: number) => ReturnType<Rooms["removeMember"]>;
};

export function announcedRooms(store: RoomStore, onChange: () => void, onRemoved: () => void): RoomStore {
  const telling = <Value>(value: Value): Value => {
    onChange();
    return value;
  };
  return {
    ...store,
    createRoom: (...given) => telling(store.createRoom(...given)),
    renameRoom: (...given) => telling(store.renameRoom(...given)),
    removeRoom: (...given) => {
      const removed = telling(store.removeRoom(...given));
      if (removed === "removed") onRemoved();
      return removed;
    },
    addMember: (...given) => telling(store.addMember(...given)),
    removeMember: (...given) => telling(store.removeMember(...given)),
    saveMessage: (...given) => telling(store.saveMessage(...given)),
    saveInThread: (...given) => telling(store.saveInThread(...given)),
    writeAsBot: (...given) => telling(store.writeAsBot(...given)),
    callAgain: (...given) => telling(store.callAgain(...given)),
    callOverLimit: (...given) => telling(store.callOverLimit(...given)),
  };
}

function linesThatFit(lines: readonly SavedRoomLine[]): readonly SavedRoomLine[] {
  let characters = 0;
  const firstOver = lines.findIndex(({ text }, index) => {
    characters += text.length;
    return index > 0 && characters > mostCharacters;
  });
  return firstOver === -1 ? lines : lines.slice(0, firstOver);
}

function partOf(lines: readonly SavedRoomLine[], place: RoomPlace): RoomPart {
  const shown = linesThatFit(lines.slice(0, mostLines));
  return { messages: place.kind === "after" ? shown : shown.toReversed(), hasMore: shown.length < lines.length };
}

export function createRoomsPage(rooms: Rooms, store: RoomsPageStore & Pick<RoomTurnsStore, "roomLines">, clock: () => RoomClock, now: () => number): RoomsPage {
  return {
    summaries: () => {
      try {
        const current = clock();
        const lines = new Map(store.roomLines().map((line) => [line.room, line]));
        const turnsOf = (place: number): readonly RoomTurn[] => {
          const line = lines.get(place);
          return line ? turnsIn(line, current, now()).turns : [];
        };
        return store.summaries().map((room) => ({ ...room, turns: turnsOf(room.id), openThreads: room.openThreads.map(({ thread, ...shown }) => ({ ...shown, turns: turnsOf(thread) })) }));
      } catch {
        return null;
      }
    },

    part: (room, place) => {
      const lines = store.lines(room, place, mostLines + 1);
      return lines && partOf(lines, place);
    },

    threadPart: (first, place) => {
      const thread = store.threadLines(first, place, mostLines + 1);
      return thread && { first: thread.first, ...partOf(thread.lines, place) };
    },

    create: (room) => rooms.createRoom(room, now()),
    rename: rooms.renameRoom,
    remove: (room) => rooms.removeRoom(room, now()),
    addMember: rooms.addMember,
    removeMember: (room, bot) => rooms.removeMember(room, bot, now()),
  };
}
