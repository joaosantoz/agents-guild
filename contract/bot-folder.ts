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
};

// "from" and "conversation" are what the user saw. If one of them is different now, the answer is "folder_changed" and nothing changes.
export type ChangeFolderRequest = LookAtFolderRequest & { readonly from: string; readonly conversation: ConversationAfterMove };
