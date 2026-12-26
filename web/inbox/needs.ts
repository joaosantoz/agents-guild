import type { Pressed } from "../search/shortcut.ts";
import type { Face } from "../bots/motion.ts";
import type { Mark } from "../list/bot-row.ts";
import type { Place, ShownLine } from "./lines.ts";

// A line of the Inbox that asks something of the user, with the bot that its picture shows. A crash has several in "bots", and only the Inbox shows it.
export type Need = { readonly key: string; readonly bot: number; readonly sinceMilliseconds: number; readonly shown: ShownLine; readonly isOff?: boolean; readonly bots?: readonly number[] };
export type Conversation = { readonly kind: "bot" | "room"; readonly id: number; readonly thread?: number | null };
export type Destination = { readonly kind: "conversation"; readonly bot: number; readonly isToTerminal: boolean } | { readonly kind: "place"; readonly place: Place } | { readonly kind: "inbox" };
export type LastOpened = { readonly key: string; readonly at: number };
type Exists = { readonly bots: readonly { readonly id: number }[]; readonly rooms: readonly { readonly id: number }[] };

const mostPictures = 3;

// The terminal of a bot is part of its conversation, and so is a terminal that isn't known anymore.
const isOfBot = (place: Place | null): boolean => place === null || place.kind === "terminal" || place.kind === "conversation";

export function isIn({ bot, bots, shown: { place } }: Need, open: Conversation | null): boolean {
  if (bots) return false;
  if (open?.kind === "bot") return isOfBot(place) && bot === open.id;
  return open?.kind === "room" && place?.kind === "room" && place.room === open.id && (place.thread ?? null) === (open.thread ?? null);
}

export function destinationOf({ bot, bots: several, shown: { place } }: Need, { bots, rooms }: Exists, hasTerminal: (address: string) => boolean): Destination {
  if (several) return { kind: "inbox" };
  if (place?.kind === "card") return { kind: "place", place };
  if (place?.kind === "room") return rooms.some(({ id }) => id === place.room) ? { kind: "place", place } : { kind: "inbox" };
  if (!bots.some(({ id }) => id === bot)) return { kind: "inbox" };
  if (place?.kind === "conversation") return { kind: "place", place };
  return { kind: "conversation", bot, isToTerminal: place?.kind === "terminal" && hasTerminal(place.address) };
}

// The one after the last that was opened, past what is on the screen already. When the last one left, another has its place.
export function nextOf(needs: readonly Need[], isShown: (need: Need) => boolean, last: LastOpened | null): Need | null {
  const found = needs.findIndex(({ key }) => key === last?.key);
  const start = found === -1 ? (last?.at ?? 0) : found + 1;
  const turned = [...needs.slice(start), ...needs.slice(0, start)];
  return turned.find((need) => !isShown(need)) ?? turned[0] ?? null;
}

// What enters while the pointer is there waits. What was solved leaves at once.
export const steadyNeeds = (needs: readonly Need[], held: ReadonlySet<string> | null): readonly Need[] => (held ? needs.filter(({ key }) => held.has(key)) : needs);

// The pictures of one line, when it is alone.
export const botsOf = ({ bot, bots }: Need): readonly number[] => (bots ?? [bot]).slice(0, mostPictures);

export const picturesOf = (needs: readonly Need[]): readonly Need[] => needs.filter(({ bot, bots }, at) => bots?.length !== 0 && needs.findIndex((other) => other.bot === bot) === at).slice(0, mostPictures);

export const waitText = (count: number, hasOneHere: boolean): string => `${hasOneHere ? " more" : ""} ${count === 1 ? "waits" : "wait"} for you`;

export const reasonOf = ({ shown: { text, notes, items } }: Need): string => text ?? notes[0] ?? items[0]?.note ?? "";

export const nameOf = ({ shown: { bot, state } }: Need): string => [bot, state].filter(Boolean).join(": ");

export const wholeName = (need: Need): string => [nameOf(need), reasonOf(need)].filter(Boolean).join(". ");

export function markOf({ shown: { tone } }: Need): Exclude<Mark, "new"> | null {
  if (tone === "needsYou") return "asks";
  return tone === "error" ? "problem" : null;
}

// A bot that another one turned off sleeps here too.
export const faceOf = (need: Need): Face => markOf(need) ?? (need.isOff ? "off" : "awake");

export const nextName = (apple: boolean): string => (apple ? "⌘J" : "Ctrl+J");

export function isNextKey({ key, metaKey, ctrlKey, altKey, shiftKey, isComposing }: Pressed, place: { readonly isApple: boolean; readonly isInTerminal: boolean }): boolean {
  if (key.toLowerCase() !== "j" || altKey || shiftKey || isComposing) return false;
  return place.isApple ? metaKey && !ctrlKey : ctrlKey && !metaKey && !place.isInTerminal;
}
