import type { RoomPlace, RoomsPageStore, RoomSummary, SavedRoomLine } from "../ports/rooms-page.ts";
import type { RoomTurnsStore } from "../ports/room-turns.ts";
import type { RoomStore } from "../ports/rooms.ts";
import { type RoomClock, type RoomTurn, turnsIn } from "./room-turns.ts";
import { roomsWithoutAnswers } from "./wait-text.ts";

export const mostLines = 50;
const mostCharacters = 512 * 1024;
const notCountingYet: RoomClock = { countingSinceMilliseconds: null, isPaused: false, isConnected: true, workOf: () => null };

type Rooms = Pick<RoomStore, "createRoom" | "renameRoom" | "removeRoom" | "addMember" | "removeMember">;

export type RoomPart = { readonly messages: readonly SavedRoomLine[]; readonly hasMore: boolean };

export type RoomInState = RoomSummary & { readonly turns: readonly RoomTurn[] };

export type RoomsPage = {
  readonly summaries: () => readonly RoomInState[] | null;
  readonly part: (room: number, place: RoomPlace) => RoomPart | null;
  readonly create: (room: Parameters<Rooms["createRoom"]>[0]) => ReturnType<Rooms["createRoom"]>;
  readonly rename: Rooms["renameRoom"];
  readonly remove: (room: number) => ReturnType<Rooms["removeRoom"]>;
  readonly addMember: Rooms["addMember"];
  readonly removeMember: (room: number, bot: number) => ReturnType<Rooms["removeMember"]>;
};

export function announcedRooms(store: RoomStore, onChange: () => void): RoomStore {
  const telling = <Value>(value: Value): Value => {
    onChange();
    return value;
  };
  return {
    ...store,
    createRoom: (...given) => telling(store.createRoom(...given)),
    renameRoom: (...given) => telling(store.renameRoom(...given)),
    removeRoom: (...given) => telling(store.removeRoom(...given)),
    addMember: (...given) => telling(store.addMember(...given)),
    removeMember: (...given) => telling(store.removeMember(...given)),
    saveMessage: (...given) => telling(store.saveMessage(...given)),
    callAgain: (...given) => telling(store.callAgain(...given)),
    callOverLimit: (...given) => telling(store.callOverLimit(...given)),
  };
}

const explained = <Call extends { readonly state: string | null; readonly reason: string | null }>(call: Call): Call => (call.state === "waiting" && call.reason === null ? { ...call, reason: roomsWithoutAnswers } : call);

function linesThatFit(lines: readonly SavedRoomLine[]): readonly SavedRoomLine[] {
  let characters = 0;
  const firstOver = lines.findIndex(({ text }, index) => {
    characters += text.length;
    return index > 0 && characters > mostCharacters;
  });
  return firstOver === -1 ? lines : lines.slice(0, firstOver);
}

export function createRoomsPage(rooms: Rooms, store: RoomsPageStore & RoomTurnsStore, now: () => number): RoomsPage {
  return {
    summaries: () => {
      try {
        const lines = new Map(store.roomLines().map((line) => [line.room, line]));
        return store.summaries().map((room) => {
          const line = lines.get(room.id);
          return { ...room, openCalls: room.openCalls.map(explained), turns: line ? turnsIn(line, notCountingYet, now()).turns : [] };
        });
      } catch {
        return null;
      }
    },

    part: (room, place) => {
      const lines = store.lines(room, place, mostLines + 1);
      if (!lines) return null;
      const shown = linesThatFit(lines.slice(0, mostLines));
      const messages = shown.map((line) => ({ ...line, calls: line.calls.map(explained) }));
      return { messages: place.kind === "after" ? messages : messages.toReversed(), hasMore: shown.length < lines.length };
    },

    create: (room) => rooms.createRoom(room, now()),
    rename: rooms.renameRoom,
    remove: (room) => rooms.removeRoom(room, now()),
    addMember: rooms.addMember,
    removeMember: (room, bot) => rooms.removeMember(room, bot, now()),
  };
}
