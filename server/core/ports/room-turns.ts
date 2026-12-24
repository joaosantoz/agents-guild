import type { DeliveryState } from "./deliveries.ts";

export type TurnCall = {
  readonly bot: number;
  readonly state: DeliveryState | null;
  readonly endedAtMilliseconds: number | null;
  readonly isOldestOfDelivery: boolean;
  readonly isBotOn: boolean;
  readonly isBotHeld: boolean;
  readonly isInAnotherTurn: boolean;
};

export type TurnMessage = {
  readonly room: number;
  readonly message: number;
  readonly writtenAtMilliseconds: number;
  readonly calls: readonly TurnCall[];
};

export interface RoomTurnsStore {
  turnMessages(): readonly TurnMessage[];
}
