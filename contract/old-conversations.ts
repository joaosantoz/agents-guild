// A conversation that was in the folder of the bot before this app opened it. "text" is the beginning of the last message, in one line of up to 200 characters.
export type OldConversation = {
  readonly id: string;
  // Null when the end of the file, up to 8 MB, has no message.
  readonly lastMessage: { readonly author: "user" | "bot"; readonly atMilliseconds: number; readonly text: string } | null;
};

// "unreadable" counts the files that the app couldn't read. "hasMore" says that the folder has more files than the app looks at.
// "present" is the conversation that is open in the bot now. When the app began it, it is the answer "new conversation", and isn't in the list.
export type OldConversationsAnswer = { readonly present: { readonly id: string; readonly isNew: boolean } | null; readonly conversations: readonly OldConversation[]; readonly unreadable: number; readonly hasMore: boolean };

// The body of the start of a bot, only when the user chose. Null begins a new conversation.
// "isConfirmed" says that the user was asked to close the conversation in other programs.
export type StartBotRequest = { readonly conversation: string | null; readonly isConfirmed: boolean };

// The error "conversation_open" also has this, for the user to find the program.
export type ConversationHolder = { readonly process: number; readonly folder: string };
