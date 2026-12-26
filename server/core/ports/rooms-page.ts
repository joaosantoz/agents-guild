import type { Work } from "./background.ts";
import type { DeliveryState } from "./deliveries.ts";
import type { ShownFile, ShownImage } from "./images.ts";
import type { ShownQuote } from "./quotes.ts";
import type { Room } from "./rooms.ts";

export type RoomCallState = {
  readonly bot: number;
  readonly name: string;
  readonly kind: "call" | "over the limit";
  readonly delivery: number | null;
  readonly state: DeliveryState | null;
  readonly reason: string | null;
  readonly detail: string | null;
};

// `messages` leaves out the ones of the app. `lastMessage` has them too, as in a room.
export type ThreadSummary = { readonly messages: number; readonly lastMessage: number; readonly lastAtMilliseconds: number };

export type SavedRoomLine = {
  readonly id: number;
  readonly atMilliseconds: number;
  readonly author: { readonly kind: "user" | "app"; readonly name: null } | { readonly kind: "bot"; readonly bot: number; readonly name: string };
  readonly text: string;
  readonly quote: ShownQuote | null;
  readonly images?: readonly ShownImage[];
  readonly files?: readonly ShownFile[];
  readonly isContinuation: boolean;
  readonly isLastContinuation: boolean;
  readonly calls: readonly RoomCallState[];
  readonly leftWork: readonly Work[];
  readonly thread: ThreadSummary | null;
};

export type OpenRoomCall = {
  readonly bot: number;
  readonly delivery: number;
  readonly message: number;
  readonly state: DeliveryState;
  readonly reason: string | null;
  readonly detail: string | null;
  readonly waitingMessages: number;
};

export type RoomLastLine = Pick<SavedRoomLine, "author" | "atMilliseconds" | "text">;

export type RoomSummary = Pick<Room, "id" | "project" | "name"> & {
  readonly members: readonly number[];
  readonly lastMessage: number;
  readonly lastLine: RoomLastLine | null;
  readonly lastCall: number;
  readonly openCalls: readonly OpenRoomCall[];
  readonly lastThreadMessage: number;
  readonly openThreads: readonly { readonly thread: number; readonly first: number; readonly openCalls: readonly OpenRoomCall[] }[];
};

export type RoomPlace = { readonly kind: "newest" } | { readonly kind: "before" | "after"; readonly message: number };

export interface RoomsPageStore {
  summaries(): readonly RoomSummary[];
  lines(room: number, place: RoomPlace, limit: number): readonly SavedRoomLine[] | null;
  threadLines(first: number, place: RoomPlace, limit: number): { readonly first: SavedRoomLine; readonly lines: readonly SavedRoomLine[] } | null;
}
