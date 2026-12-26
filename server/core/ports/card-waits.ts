import type { CardKey, Place } from "./board.ts";

// `isStartedAgain` is a card in Done that the user started again, and that didn't go yet.
export type WaitedCard = { readonly number: number; readonly title: string; readonly version: number; readonly isRemoved: boolean; readonly place: Place; readonly isStartedAgain: boolean; readonly lastDone: LastDone | null };

export type LastDone = { readonly change: number; readonly byBot: number | null; readonly isConfirmed: boolean };

export type WaitView = { readonly version: number; readonly isSameCard: boolean; readonly isOnBoard: boolean; readonly isInList: boolean; readonly count: number; readonly makesCircle: boolean };

// A card of the project named by a result. Without `waited`, it never was on the board.
export type NamedWait = Omit<WaitView, "version"> & { readonly number: number; readonly waited: WaitedCard | null };

export type DoneView = { readonly version: number; readonly place: Place; readonly lastDone: LastDone | null };

export type WaitWrite = { readonly kind: "add" | "remove" };

export type DoneWrite = { readonly kind: "confirm"; readonly change: number };

// A card that the user started and that waits for others.
export type WaitingCard = { readonly project: number; readonly number: number; readonly title: string; readonly bot: number; readonly startedAtMilliseconds: number; readonly waitsFor: readonly WaitedCard[] };

// The app or a bot ended the wait, and the user hasn't touched the card after that.
// `owner` is the bot, which may be removed.
export type EndedWait = { readonly number: number; readonly title: string; readonly bot: number; readonly reason: string; readonly endedAtMilliseconds: number; readonly owner: { readonly name: string; readonly project: number } };

export interface WaitStore {
  waitsFor(key: CardKey): readonly WaitedCard[];
  waiting(project: number | null): readonly WaitingCard[];
  endedWaits(): readonly EndedWait[];
  change<Refusal extends string>(key: CardKey, other: number, decide: (view: WaitView) => WaitWrite | Refusal, nowMilliseconds: number): "changed" | "cardNotFound" | Refusal;
  confirmDone<Refusal extends string>(key: CardKey, decide: (view: DoneView) => DoneWrite | Refusal, nowMilliseconds: number): "confirmed" | "cardNotFound" | Refusal;
}
