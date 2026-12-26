import type { PageKind } from "../list/places.ts";

type OfProject = Extract<PageKind, "rooms" | "board" | "team" | "notes" | "usage">;

// A place of the page that has its own address. `start` is the page without any of them.
export type Spot =
  | { readonly kind: "start" }
  | { readonly kind: "bot"; readonly bot: number }
  | { readonly kind: "room"; readonly room: number; readonly thread: number | null }
  | { readonly kind: "inbox" | "others" }
  | { readonly kind: OfProject; readonly project: number };

const start: Spot = { kind: "start" };
const number = "([1-9]\\d{0,14})";
const [ofBot, ofRoom, ofProject] = [`^#bot/${number}$`, `^#room/${number}(?:/thread/${number})?$`, `^#(rooms|board|team|notes|usage)/${number}$`].map((text) => new RegExp(text)) as [RegExp, RegExp, RegExp];

// The address can be written by anybody, so only a known word with whole numbers is a place.
export function spotOf(hash: string): Spot {
  if (hash === "#inbox" || hash === "#others") return { kind: hash === "#inbox" ? "inbox" : "others" };
  const [, bot] = ofBot.exec(hash) ?? [];
  if (bot) return { kind: "bot", bot: Number(bot) };
  const [, room, thread] = ofRoom.exec(hash) ?? [];
  if (room) return { kind: "room", room: Number(room), thread: thread ? Number(thread) : null };
  const [, page, project] = ofProject.exec(hash) ?? [];
  return page && project ? { kind: page as OfProject, project: Number(project) } : start;
}

export function hashOf(spot: Spot): string {
  if (spot.kind === "start") return "";
  if (spot.kind === "bot") return `#bot/${spot.bot}`;
  if (spot.kind === "room") return `#room/${spot.room}${spot.thread === null ? "" : `/thread/${spot.thread}`}`;
  return "project" in spot ? `#${spot.kind}/${spot.project}` : `#${spot.kind}`;
}
