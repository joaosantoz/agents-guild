export type SearchAuthor = { readonly kind: "user" } | { readonly kind: "bot"; readonly bot: number; readonly name: string; readonly isRemoved: boolean };

// `thread` is the first message of the thread, and is absent outside a thread.
export type SearchPlace =
  | { readonly kind: "room"; readonly room: number; readonly thread?: number; readonly name: string }
  | { readonly kind: "conversation"; readonly bot: number; readonly name: string }
  | { readonly kind: "card"; readonly number: number; readonly key: string; readonly title: string };

export type FoundText = {
  readonly kind: "message" | "card" | "comment";
  readonly id: number;
  readonly place: SearchPlace;
  readonly author: SearchAuthor;
  readonly atMilliseconds: number;
  readonly texts: readonly string[];
};

export type SearchProject = { readonly id: number; readonly name: string };

export type FoundCard = FoundText & { readonly project: SearchProject };

export type SavedMessage = {
  readonly text: string;
  readonly target: { readonly delivery: number; readonly what: "message" | "answer" } | null;
};

export type SearchName = {
  readonly kind: "bot" | "room";
  readonly id: number;
  readonly name: string;
  readonly atMilliseconds: number;
};

export type SearchProblem = "damaged" | "otherTeam" | "noSpace" | "noPermission" | "notAFile" | "other";

export class SearchError extends Error {
  readonly problem: SearchProblem;

  constructor(problem: SearchProblem, message: string) {
    super(message);
    this.name = "SearchError";
    this.problem = problem;
  }
}

export interface SearchStore {
  hasProject(project: number): boolean;
  names(project: number): readonly SearchName[];
  message(project: number, bot: number, message: number): SavedMessage | null;
  update(milliseconds: number): boolean;
  find(project: number, words: readonly string[], most: number): readonly FoundText[];
  // Of any project, because each prefix belongs to one. Capitals don't matter.
  card(prefix: string, number: number): FoundCard | null;
  remake(): void;
}
