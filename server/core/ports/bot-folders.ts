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

// A bot that changes together with the one that is asked, so its present folder doesn't count.
export type Moving = { readonly bot: number; readonly folder: string };

export interface BotFolderStore {
  // The real path of the new folder, or what refuses it. It changes nothing.
  look(asked: FolderAsked, together?: readonly Moving[]): { readonly kind: "possible"; readonly folder: string } | FolderRefusal;
  // Only the paths change, of all of these bots or of none. Everything that refuses is read again in the same transaction.
  change(changes: readonly FolderChange[]): { readonly kind: "changed" } | (({ readonly kind: "folderChanged" } | FolderRefusal) & { readonly bot: number });
  // Of the cards of the bot that aren't done.
  checksOf(bot: number): readonly { readonly card: string; readonly check: SavedCheck }[];
}
