import type { SavedCheck } from "./card-checks.ts";

export type FolderRefusal = {
  readonly kind:
    | "notFound" | "beingRemoved" | "botIsOn" | "stillClosing" | "modelChanging" | "messageBeingSent" | "turnBeingRead"
    | "sameFolder" | "folderNotFound" | "folderOfTeam" | "folderTaken" | "folderOverlapsBot" | "folderOfRemovedBot";
};

export type FolderAsked = { readonly bot: number; readonly folder: string; readonly reusesFolder: boolean };

export type FolderChange = FolderAsked & {
  // The folder that the user saw as the present one.
  readonly from: string;
  // The file of the conversation surely isn't there, so for its conversation the bot is like a new one.
  readonly losesConversation: boolean;
};

export interface BotFolderStore {
  // The real path of the new folder, or what refuses it. It changes nothing.
  look(asked: FolderAsked): { readonly kind: "possible"; readonly folder: string } | FolderRefusal;
  // Only the path of the bot changes, and everything that refuses is read again in the same transaction.
  change(change: FolderChange): { readonly kind: "changed" } | { readonly kind: "folderChanged" } | FolderRefusal;
  // Of the cards of the bot that aren't done.
  checksOf(bot: number): readonly { readonly card: string; readonly check: SavedCheck }[];
}
