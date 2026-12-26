import type { RoomView } from "../../contract/rooms.ts";
import { joined, lastLine as lineOf } from "../formatted/plain.ts";
import { authorName } from "../rooms/text.ts";
import { whenText } from "./time.ts";

export const newText = (count: number): string => (count ? `${count} new` : "");

export const withNew = (project: string, count: number): string => (count ? `${project} · ${newText(count)}` : project);

// A message with only characters that the page doesn't show has an empty text.
export function roomRow({ lastLine, members }: Pick<RoomView, "lastLine" | "members">, nameOf: (bot: number) => string, now: number): { readonly text: string; readonly when: string } {
  if (!lastLine) return { text: members.map(nameOf).join(", ") || "No bots", when: "" };
  const { author, atMilliseconds } = lastLine;
  const text = author.kind === "bot" ? lineOf(lastLine.text) : joined(lastLine.text);
  return { text: text ? `${authorName(lastLine)}: ${text}` : `${authorName(lastLine)} sent a message`, when: whenText(atMilliseconds, now) };
}
