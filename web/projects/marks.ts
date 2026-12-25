import type { InboxLineView, InboxView } from "../../contract/inbox.ts";
import type { RoomView } from "../../contract/rooms.ts";
import type { BotView } from "../../contract/team.ts";
import type { Place } from "../inbox/lines.ts";
import { asksUser, waitsText } from "../inbox/tabs.ts";

type Bots = readonly Pick<BotView, "id" | "project">[];
type Rooms = readonly Pick<RoomView, "id" | "project" | "lastMessage">[];
type Named = { readonly id: number; readonly name: string };

export type Marks = { readonly waits: number; readonly hasNew: boolean };
export type Elsewhere = { readonly where: string; readonly waits: string | null; readonly hasNew: boolean };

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

export function optionText(name: string, { waits, hasNew }: Marks): string {
  const marks = [waitsText(waits), hasNew ? "new" : null].filter((mark) => mark !== null);
  return marks.length ? `${name} (${marks.join(", ")})` : name;
}

export function elsewhereOf(others: readonly (Named & Marks)[]): Elsewhere | null {
  const marked = others.filter(({ waits, hasNew }) => waits > 0 || hasNew);
  const [first] = marked;
  if (!first) return null;
  const waits = marked.reduce((sum, one) => sum + one.waits, 0);
  return { where: marked.length === 1 ? `In ${first.name}` : "In other projects", waits: waitsText(waits), hasNew: marked.some(({ hasNew }) => hasNew) };
}

export function projectOfPlace(place: Place, bots: Bots, rooms: Rooms): number | null {
  if (place.kind === "card") return place.project;
  if (place.kind === "conversation") return bots.find(({ id }) => id === place.bot)?.project ?? null;
  return place.kind === "room" ? (rooms.find(({ id }) => id === place.room)?.project ?? null) : null;
}
