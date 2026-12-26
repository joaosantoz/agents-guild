export type SearchAuthor = { readonly kind: "user" } | { readonly kind: "bot"; readonly bot: number; readonly name: string; readonly isRemoved: boolean };

// `thread` is the first message of the thread, and is absent outside a thread.
export type SearchPlace =
  | { readonly kind: "room"; readonly room: number; readonly thread?: number; readonly name: string }
  | { readonly kind: "conversation"; readonly bot: number; readonly name: string }
  | { readonly kind: "card"; readonly number: number; readonly key: string; readonly title: string };

export type SearchResult = {
  readonly kind: "bot" | "room" | "message" | "card" | "comment";
  readonly id: number;
  readonly place: SearchPlace;
  readonly author: SearchAuthor | null;
  readonly atMilliseconds: number;
  // Only for a card that was found by its key in another project than the one that was searched.
  readonly project?: { readonly id: number; readonly name: string };
  readonly piece: {
    readonly text: string;
    readonly matches: readonly (readonly [start: number, end: number])[];
    readonly isCutBefore: boolean;
    readonly isCutAfter: boolean;
  };
};

export type SavedMessageAnswer = {
  readonly text: string;
  readonly cutFrom: number | null;
  readonly target: { readonly delivery: number; readonly what: "message" | "answer" } | null;
};

// "messages" are of conversations and rooms. "cards" are cards and their comments. Without a choice, the search also has the names of bots and rooms.
export type SearchChoice = "messages" | "cards";

// `text` and `only` are the ones of the request, and `only` is absent when it had none.
export type SearchAnswer = {
  readonly text: string;
  readonly only?: SearchChoice;
  readonly results: readonly SearchResult[];
  readonly hasMore: boolean;
  readonly isComplete: boolean;
};
