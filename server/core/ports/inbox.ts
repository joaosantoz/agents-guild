import type { LastWords, WrittenAfter } from "./works.ts";
import type { WaitingFor } from "./bot-orders.ts";
import type { OffReason } from "./sessions.ts";
import type { CardMessage } from "./works.ts";

export type UserRules = {
  readonly isUserName: (name: string) => boolean;
  readonly callIn: (text: string, bots: readonly string[]) => string | null;
};

// `thread` is the first message of the thread, and is absent outside a thread.
export type UserCall = {
  readonly id: number;
  readonly project: number;
  readonly bot: number;
  readonly place: { readonly kind: "chat"; readonly delivery: number } | { readonly kind: "room"; readonly room: number; readonly thread?: number; readonly delivery: number | null; readonly message: number } | { readonly kind: "card"; readonly number: number };
  readonly paragraph: string;
  readonly createdAtMilliseconds: number;
};

export type RunQuestion = { readonly project: number; readonly number: number; readonly run: number; readonly question: number; readonly bot: number; readonly text: string | null; readonly sinceMilliseconds: number; readonly written?: WrittenAfter; readonly lastWords?: LastWords };

export type PendingCheck = { readonly kind: "checkFailed" | "checkNeedsUser"; readonly bot: number; readonly card: { readonly number: number; readonly title: string }; readonly sinceMilliseconds: number };

export type EndedBadly = {
  readonly bot: number;
  readonly delivery: number;
  readonly room: number | null;
  readonly thread?: number;
  readonly message: number | null;
  readonly state: "failed" | "interrupted";
  readonly wasStopped: boolean;
  readonly reason: string;
  readonly text: string;
  readonly ofCard?: CardMessage;
  readonly endedAtMilliseconds: number;
};

export type SavedTroubles = {
  readonly ended: readonly EndedBadly[];
  // `waiting` comes only with "stopped by a bot".
  readonly off: readonly { readonly bot: number; readonly reason: OffReason; readonly waiting?: WaitingFor; readonly sinceMilliseconds: number }[];
  readonly pairs: readonly { readonly bot: number; readonly other: number; readonly sinceMilliseconds: number }[];
  readonly longWaits: readonly { readonly bot: number; readonly delivery: number; readonly sinceMilliseconds: number }[];
};

export type Repeated = { readonly kind: "sent"; readonly message: number } | { readonly kind: "notFound" | "notEnded" | "inRoom" | "ofRun" | "botRemoved" | "botArchived" };

export interface InboxStore {
  calls(): readonly UserCall[];
  questions(): readonly RunQuestion[];
  pendingChecks(): readonly PendingCheck[];
  troubles(nowMilliseconds: number): SavedTroubles;
  closeCall(call: number, nowMilliseconds: number): "closed" | "notFound";
  closeDelivery(delivery: number, nowMilliseconds: number): "closed" | "notFound" | "notEnded";
  repeat(delivery: number, nowMilliseconds: number): Repeated;
}
