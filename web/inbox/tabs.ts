import type { InboxLineView, InboxView } from "../../contract/inbox.ts";
import type { Tab } from "../rooms/seen.ts";

// A limit of an agent ends by itself, so its line tells something and asks for nothing.
export const asksUser = (line: Pick<InboxLineView, "kind">): boolean => line.kind !== "limit";

const tabOf = ({ room }: { readonly room: number | null }): Tab => (room === null ? "chats" : "rooms");

function tabsOf(line: InboxLineView): readonly Tab[] {
  if (line.kind === "asks") return [line.place.kind === "room" ? "rooms" : "chats"];
  if (line.kind === "failed") return line.failures.map(tabOf);
  if (line.kind === "stopped") return [...line.interrupted.map(tabOf), ...(line.box || line.inDoubt.length || line.waiting ? (["chats"] as const) : [])];
  return asksUser(line) ? ["chats"] : [];
}

export function waitsText(count: number): string | null {
  if (count === 0) return null;
  return count === 1 ? "1 waits for you" : `${count} wait for you`;
}

export function waitingText(inbox: InboxView | null, tab: Tab): string | null {
  const count = (inbox?.lines ?? []).filter((line) => tabsOf(line).includes(tab)).length;
  return waitsText(count);
}
