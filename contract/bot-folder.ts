// "goesOn": the bot opens its conversation in the new folder. "choose": it can't, and the new folder has others.
// "beginsNew": it can't, and there are no others. "none": it has no conversation yet. "unknown": it can't be read now.
export type ConversationAfterMove = "goesOn" | "choose" | "beginsNew" | "none" | "unknown";

// A request to look changes nothing. "reusesFolder" says that the user knows that a removed bot had this folder.
export type LookAtFolderRequest = { readonly folder: string; readonly reusesFolder: boolean };

export type LookAtFolderAnswer = {
  // The real path, which the change has to send.
  readonly folder: string;
  // If the folder that the bot has now is still there.
  readonly isPresentThere: boolean;
  readonly conversation: ConversationAfterMove;
  // The keys of the cards whose Check has to be confirmed again.
  readonly checks: readonly string[];
  readonly hasInstructions: boolean;
  // Null when no other bot lost its folder in the same place.
  readonly others: LostTogether | null;
};

// Another bot whose folder isn't there. "folder" is the new one, and "problem" says why this bot can't change.
export type LostFolder = { readonly bot: number; readonly from: string; readonly folder: string } & (
  | { readonly conversation: ConversationAfterMove; readonly checks: readonly string[]; readonly hasInstructions: boolean; readonly problem: null }
  | { readonly problem: { readonly code: string; readonly message: string } }
);

// "from" is now "to" in the path of the bot and of each of these.
export type LostTogether = { readonly from: string; readonly to: string; readonly bots: readonly LostFolder[] };

export const mostOtherFolders = 500;

// "from" and "conversation" are what the user saw. If one of them is different now, the answer is "folder_changed" and nothing changes.
// The bots of "others" change together with this one, or none does. A refusal has the number of its bot in "bot".
export type ChangeFolderRequest = LookAtFolderRequest & { readonly from: string; readonly conversation: ConversationAfterMove; readonly others: readonly OtherFolderRequest[] };

export type OtherFolderRequest = { readonly bot: number; readonly folder: string; readonly from: string; readonly conversation: ConversationAfterMove };
