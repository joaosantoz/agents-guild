import type { CardKey, Place } from "./board.ts";

export type WaitedCard = { readonly number: number; readonly title: string; readonly version: number; readonly isRemoved: boolean; readonly place: Place; readonly lastDone: LastDone | null };

export type LastDone = { readonly change: number; readonly byBot: number | null; readonly isConfirmed: boolean };

export type WaitView = { readonly version: number; readonly isSameCard: boolean; readonly isOnBoard: boolean; readonly isInList: boolean; readonly count: number; readonly makesCircle: boolean };

export type DoneView = { readonly version: number; readonly place: Place; readonly lastDone: LastDone | null };

export type WaitWrite = { readonly kind: "add" | "remove" };

export type DoneWrite = { readonly kind: "confirm"; readonly change: number };

export interface WaitStore {
  waitsFor(key: CardKey): readonly WaitedCard[];
  change<Refusal extends string>(key: CardKey, other: number, decide: (view: WaitView) => WaitWrite | Refusal, nowMilliseconds: number): "changed" | "cardNotFound" | Refusal;
  confirmDone<Refusal extends string>(key: CardKey, decide: (view: DoneView) => DoneWrite | Refusal, nowMilliseconds: number): "confirmed" | "cardNotFound" | Refusal;
}
