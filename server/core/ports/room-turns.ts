import type { Author, DeliveryState } from "./deliveries.ts";

export type RoomCall = {
  readonly message: number;
  readonly author: Author;
  readonly calledAtMilliseconds: number;
  readonly position: number;
  readonly passedAtMilliseconds: number | null;
};

export type RoomCalled = {
  readonly delivery: number;
  readonly bot: number;
  readonly state: DeliveryState;
  readonly calls: readonly RoomCall[];
  readonly sendingAtMilliseconds: number | null;
  readonly isBotOn: boolean;
  readonly isBotHeld: boolean;
  readonly isInAnotherTurn: boolean;
};

export type RoomLine = {
  readonly room: number;
  readonly called: readonly RoomCalled[];
  readonly lastEndAtMilliseconds: number | null;
  readonly lastPassAtMilliseconds: number | null;
  readonly lastLateTurn: { readonly sendingAtMilliseconds: number; readonly endedAtMilliseconds: number } | null;
};

export interface RoomTurnsStore {
  roomLines(): readonly RoomLine[];
  countingSince(): number | null;
  beginCount(nowMilliseconds: number): void;
  savePasses(deliveries: readonly number[], nowMilliseconds: number): void;
}
