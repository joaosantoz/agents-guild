import type { Work } from "./background.ts";
import type { DeliveryState } from "./deliveries.ts";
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

export type SavedRoomLine = {
  readonly id: number;
  readonly atMilliseconds: number;
  readonly author: { readonly kind: "user" | "app"; readonly name: null } | { readonly kind: "bot"; readonly bot: number; readonly name: string };
  readonly text: string;
  readonly quote: ShownQuote | null;
  readonly isContinuation: boolean;
  readonly isLastContinuation: boolean;
  readonly calls: readonly RoomCallState[];
  readonly leftWork: readonly Work[];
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

export type RoomSummary = Pick<Room, "id" | "project" | "name"> & {
  readonly members: readonly number[];
  readonly lastMessage: number;
  readonly lastCall: number;
  readonly openCalls: readonly OpenRoomCall[];
};

export type RoomPlace = { readonly kind: "newest" } | { readonly kind: "before" | "after"; readonly message: number };

export interface RoomsPageStore {
  summaries(): readonly RoomSummary[];
  lines(room: number, place: RoomPlace, limit: number): readonly SavedRoomLine[] | null;
  threadLines(first: number, place: RoomPlace, limit: number): { readonly first: SavedRoomLine; readonly lines: readonly SavedRoomLine[] } | null;
}
