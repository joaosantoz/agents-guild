import type { InboxLineView, InboxView } from "../../contract/inbox.ts";

// Some lines tell something and ask for nothing. A limit of an agent ends by itself, and a long command is normal in a bot that works in silence. Turning others off is part of the work of a bot with that permission, so it asks for the user only while something waits for the bot.
export function asksUser(line: InboxLineView): boolean {
  if (line.kind !== "off" || line.reason !== "stopped by a bot") return line.kind !== "limit" && line.kind !== "silent";
  return Boolean(line.waiting && line.waiting.cards + line.waiting.messages + line.waiting.rooms);
}

// A crash waits as one, with all its bots.
export const waitsIn = (inbox: InboxView | null): number => (inbox ? inbox.lines.filter(asksUser).length + (inbox.crashes?.length ?? 0) : 0);

export function waitsText(count: number): string | null {
  if (count === 0) return null;
  return count === 1 ? "1 waits for you" : `${count} wait for you`;
}

export const inboxNumber = (count: number): string => (count > 99 ? "99+" : String(count));

export const inboxName = (waits: number, ended: number): string => ["Inbox", waitsText(waits), ended ? `${ended} ended` : null].filter(Boolean).join(", ");
