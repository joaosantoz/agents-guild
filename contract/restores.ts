import type { OpenDelivery } from "./queue.ts";

export type RestoreView = {
  readonly id: number;
  readonly restoredAtMilliseconds: number;
  readonly cancelled: number;
  readonly inDoubt: number;
  readonly cancelledRuns: number;
  readonly isSeen: boolean;
};

export type RestoredLineView = {
  readonly delivery: number;
  readonly outcome: "cancelled" | "inDoubt";
  readonly author: "user" | "bot" | "app";
  readonly authorName: string | null;
  readonly bot: string;
  readonly botId: number;
  readonly room: string | null;
  readonly text: string;
  readonly createdAtMilliseconds: number;
  readonly now: { readonly state: OpenDelivery["state"] | "finished" | "interrupted" | "failed" | "cancelled"; readonly reason: string | null };
  readonly isSentAgain: boolean;
  readonly cannotSendBecause: "alreadySent" | "inLaterCopy" | "inDoubt" | "botRemoved" | "botArchived" | "roomRemoved" | "leftRoom" | null;
};

export type RestoredMessagesAnswer = { readonly messages: readonly RestoredLineView[]; readonly hasMore: boolean };
