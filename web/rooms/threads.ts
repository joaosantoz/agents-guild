import type { InboxLineView } from "../../contract/inbox.ts";
import type { RoomMessageView, RoomView } from "../../contract/rooms.ts";
import { timeText } from "../team/queue-text.ts";
import { authorName, type NameOf } from "./text.ts";

type Thread = NonNullable<RoomMessageView["thread"]>;
export type ThreadState = { readonly kind: "asks" | "failed" | "answering" | "waits"; readonly text: string };

// The time of another day begins with the day, and the one of today with the hour.
export function repliesText({ messages, lastAtMilliseconds }: Pick<Thread, "messages" | "lastAtMilliseconds">, now: number): string {
  if (!messages) return "Open thread";
  const isToday = new Date(lastAtMilliseconds).toDateString() === new Date(now).toDateString();
  const time = isToday ? `at ${timeText(lastAtMilliseconds, now)}` : `on ${new Date(lastAtMilliseconds).toLocaleString("en", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}`;
  return `${messages === 1 ? "1 reply" : `${messages} replies`}, the last ${time}`;
}

const several = (bots: readonly number[], nameOf: NameOf, one: string, more: string): string => {
  const [first = 0, ...rest] = new Set(bots);
  return rest.length ? `${nameOf(first)} and ${rest.length} more ${more}` : `${nameOf(first)} ${one}`;
};

export type ThreadLink = { readonly text: string; readonly label: string; readonly isNew: boolean; readonly state: ThreadState | null };

type Around = { readonly room: Pick<RoomView, "id" | "openThreads">; readonly lines: readonly InboxLineView[]; readonly nameOf: NameOf; readonly now: number; readonly isNew: (thread: { readonly first: number; readonly lastMessage: number }) => boolean };

export function threadLinks(messages: readonly RoomMessageView[], { room, lines, nameOf, now, isNew }: Around): ReadonlyMap<number, ThreadLink> {
  return new Map(messages.flatMap((message) => {
    const { id, thread } = message;
    if (!thread) return [];
    const text = repliesText(thread, now);
    const label = `Open the thread of ${authorName(message)}${thread.messages ? `: ${text}` : ""}`;
    return [[id, { text, label, isNew: isNew({ first: id, lastMessage: thread.lastMessage }), state: stateOfThread(id, room, lines, nameOf) }] as const];
  }));
}

const isEndedIn = (room: number, thread: number) => (ended: { readonly room: number | null; readonly thread?: number }): boolean => ended.room === room && ended.thread === thread;

function hasEndedIn(line: InboxLineView, isHere: ReturnType<typeof isEndedIn>): boolean {
  if (line.kind === "failed") return line.failures.some(isHere);
  return line.kind === "stopped" && line.interrupted.some(isHere);
}

// Only the first state that is true: what needs the user comes before what the bots do.
export function stateOfThread(first: number, { id: room, openThreads }: Pick<RoomView, "id" | "openThreads">, lines: readonly InboxLineView[], nameOf: NameOf): ThreadState | null {
  const asking = lines.filter((line) => line.kind === "asks" && line.place.kind === "room" && line.place.room === room && line.place.thread === first).map(({ bot }) => bot);
  if (asking.length) return { kind: "asks", text: several(asking, nameOf, "asks you", "ask you") };
  const ended = lines.filter((line) => hasEndedIn(line, isEndedIn(room, first))).map(({ bot }) => bot);
  if (ended.length) return { kind: "failed", text: several(ended, nameOf, "didn't answer", "didn't answer") };
  const { turns = [], openCalls = [] } = openThreads.find((thread) => thread.first === first) ?? {};
  const answering = turns.filter(({ kind }) => kind === "answering").map(({ bot }) => bot);
  if (answering.length) return { kind: "answering", text: several(answering, nameOf, "is answering", "are answering") };
  return openCalls.length ? { kind: "waits", text: several(openCalls.map(({ bot }) => bot), nameOf, "waits", "wait") } : null;
}
