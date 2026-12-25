import type { InboxLineView, InboxView } from "../../contract/inbox.ts";
import type { RoomView } from "../../contract/rooms.ts";
import type { BotView } from "../../contract/team.ts";
import type { Place } from "../inbox/lines.ts";
import { asksUser } from "../inbox/waits.ts";

type Bots = readonly Pick<BotView, "id" | "project">[];
type Rooms = readonly Pick<RoomView, "id" | "project" | "lastMessage">[];

export type Marks = { readonly waits: number; readonly hasNew: boolean };

export function inboxOf(inbox: InboxView | null, bots: Bots, project: number | null): InboxView | null {
  const own = new Set(bots.filter((bot) => bot.project === project).map(({ id }) => id));
  const isOwn = (line: InboxLineView): boolean => {
    if (line.kind === "waitEnded") return line.owner.project === project;
    return (line.kind === "limit" ? line.bots : [line.bot]).some((bot) => own.has(bot));
  };
  return inbox && { ...inbox, lines: inbox.lines.filter(isOwn) };
}

export function marksOf(project: number, inbox: InboxView | null, bots: Bots, newRooms: Rooms): Marks {
  return { waits: inboxOf(inbox, bots, project)?.lines.filter(asksUser).length ?? 0, hasNew: newRooms.some((room) => room.project === project) };
}

export function projectOfPlace(place: Place, bots: Bots, rooms: Rooms): number | null {
  if (place.kind === "card") return place.project;
  if (place.kind === "conversation") return bots.find(({ id }) => id === place.bot)?.project ?? null;
  return place.kind === "room" ? (rooms.find(({ id }) => id === place.room)?.project ?? null) : null;
}
