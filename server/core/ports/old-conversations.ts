export type OldConversation = {
  readonly id: string;
  readonly lastMessage: { readonly author: "user" | "bot"; readonly atMilliseconds: number; readonly text: string } | null;
};

export type OldList = { readonly conversations: readonly OldConversation[]; readonly unreadable: number; readonly hasMore: boolean };

export type Holder = { readonly process: number; readonly folder: string };

export interface OldConversations {
  // The newest first, only the ones that began in this folder.
  list(folder: string): Promise<OldList>;
  // The program that surely has the conversation open. Null proves nothing.
  holderOf(conversation: string): Promise<Holder | null>;
}
