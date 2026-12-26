import { everyone } from "../ports/names.ts";
import type { MemberOfRoom, OwnRoom, RoomStore } from "../ports/rooms.ts";
import { problemWithText } from "./text.ts";
import { namesIn } from "./written-names.ts";

export type RoomAction =
  | { readonly kind: "listRooms" }
  | { readonly kind: "writeInRoom"; readonly room: string; readonly text: string; readonly after: number | null; readonly inRoom?: true };

type ShownMember = Pick<MemberOfRoom, "name" | "isOn">;

export type RoomAnswer =
  | { readonly kind: "ownRooms"; readonly rooms: readonly { readonly name: string; readonly members: readonly ShownMember[] }[] }
  | {
      readonly kind: "writtenInRoom";
      readonly message: number;
      readonly isInThread: boolean;
      readonly called: readonly ShownMember[];
      readonly callsUser: boolean;
      readonly notCalled: { readonly names: readonly string[]; readonly because: "limit" | "unknownTurn" } | null;
      readonly archived?: readonly string[];
      readonly namesEveryone: boolean;
    }
  | { readonly kind: "alreadyInRoom"; readonly message: number; readonly createdAtMilliseconds: number; readonly isInThread: boolean }
  | { readonly kind: "refused"; readonly reason: string };

const shown = ({ name, isOn }: MemberOfRoom): ShownMember => ({ name, isOn });
const shownRoom = ({ name, members }: OwnRoom) => ({ name, members: members.map(shown) });

export function createRoomCommand(store: Pick<RoomStore, "roomsOf" | "writeAsBot">, now: () => number, team: string): (session: number, action: RoomAction) => RoomAnswer | null {
  function write(session: number, { room, text: given, after, inRoom }: Extract<RoomAction, { readonly kind: "writeInRoom" }>): RoomAnswer | null {
    const problem = problemWithText(given);
    if (problem) return { kind: "refused", reason: `${problem} Nothing was saved.` };
    const text = given.toWellFormed();
    const saved = store.writeAsBot({ session, room, text, after, inRoom: inRoom === true }, now());
    if (saved.kind === "notMember") return { kind: "refused", reason: `You aren't in a room with this name. Nothing was saved. To see your rooms, run: ${team} room list` };
    if (saved.kind === "alreadyThere") return { kind: "alreadyInRoom", message: saved.message, createdAtMilliseconds: saved.createdAtMilliseconds, isInThread: saved.isInThread };
    if (saved.kind !== "saved") return null;
    const { message, members, mentions, callsUser, isTurnKnown, isInThread, archived } = saved;
    const named = (kind: "call" | "over the limit") => mentions.filter((mention) => mention.kind === kind).flatMap(({ bot }) => members.find((member) => member.bot === bot) ?? []);
    const ignored = named("over the limit").map(({ name }) => name);
    return {
      kind: "writtenInRoom",
      message,
      isInThread,
      called: named("call").map(shown),
      callsUser,
      notCalled: ignored.length ? { names: ignored, because: isTurnKnown ? "limit" : "unknownTurn" } : null,
      ...(archived.length && { archived }),
      namesEveryone: namesIn(text, [...members.map(({ name }) => name), everyone]).some(({ name, calls }) => calls && name === everyone),
    };
  }

  return (session, action) => {
    if (action.kind === "writeInRoom") return write(session, action);
    const rooms = store.roomsOf(session);
    return rooms && { kind: "ownRooms", rooms: rooms.map(shownRoom) };
  };
}
