import type { Author, DeliveryState } from "./deliveries.ts";

export type SavedRestore = {
  readonly id: number;
  readonly restoredAtMilliseconds: number;
  readonly cancelled: number;
  readonly inDoubt: number;
  readonly cancelledRuns: number;
  readonly isSeen: boolean;
};

export type RestoredMessage = {
  readonly delivery: number;
  readonly outcome: "cancelled" | "inDoubt";
  readonly author: Author["kind"];
  readonly authorName: string | null;
  readonly bot: { readonly id: number; readonly name: string; readonly isRemoved: boolean; readonly isArchived: boolean };
  readonly room: { readonly name: string; readonly isRemoved: boolean; readonly hasBot: boolean } | null;
  readonly text: string;
  readonly createdAtMilliseconds: number;
  readonly now: { readonly state: DeliveryState; readonly reason: string | null };
  readonly isSentAgain: boolean;
  readonly isInLaterCopy: boolean;
};

export type OldTeam = { readonly id: string; readonly restoredAtMilliseconds: number };

export type SentRestored = { readonly kind: "sent"; readonly delivery: number } | { readonly kind: "notFound" | "botRemoved" | "botArchived" | "notInRoom" | "anotherCallOpen" | "calledAgain" };

export interface RestoreStore {
  restores(): readonly SavedRestore[];
  restoredMessages(restore: number, before: number | null, most: number): readonly RestoredMessage[] | null;
  closeNotice(restore: number, nowMilliseconds: number): boolean;
  sendRestored(delivery: number, nowMilliseconds: number): SentRestored;
}
