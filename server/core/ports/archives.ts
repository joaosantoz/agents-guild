import type { FolderRefusal } from "./bot-folders.ts";

// What stops the user from archiving. A bot that is on is turned off first, by the user.
export type ArchiveRefusal = { readonly kind: Extract<FolderRefusal["kind"], "notFound" | "beingRemoved" | "botIsOn" | "stillClosing" | "modelChanging" | "messageBeingSent" | "turnBeingRead"> };

export type CardOfBot = { readonly key: string; readonly title: string; readonly hasOpenRun: boolean };

// The cards and the messages of the user stay. Reminders, open runs and the other messages end.
export type WaitingOfBot = {
  readonly cards: readonly CardOfBot[];
  readonly messagesOfUser: number;
  readonly otherMessages: number;
  readonly questions: number;
  readonly reminders: number;
};

export type Archived = { readonly kind: "archived"; readonly ended: WaitingOfBot } | { readonly kind: "alreadyArchived" };
export type BroughtBack = { readonly kind: "broughtBack" | "notArchived"; readonly messagesOfUser: number };

export interface ArchiveStore {
  waitingOfBot(bot: number): WaitingOfBot | null;
  archiveBot(bot: number, nowMilliseconds: number): Archived | ArchiveRefusal;
  bringBackBot(bot: number, nowMilliseconds: number): BroughtBack | { readonly kind: "notFound" };
}
