export type NoteCaller = { readonly kind: "user"; readonly project: number } | { readonly kind: "session"; readonly session: number };

export type Note = {
  readonly id: number;
  readonly text: string;
  readonly author: { readonly kind: "user" } | { readonly kind: "bot"; readonly name: string; readonly isRemoved: boolean };
  readonly isDecision: boolean;
  readonly createdAtMilliseconds: number;
};

export type NewNote = { readonly text: string; readonly sameAs: string; readonly isDecision: boolean };

export type AddedNote =
  | { readonly kind: "added" | "alreadyThere"; readonly note: number }
  | { readonly kind: "tooMany"; readonly active: number }
  | { readonly kind: "removedByUser" | "notACaller" | "onlyUserDecides" };

export type RemovedNote = { readonly kind: "removed" | "alreadyRemoved" | "notYours" | "notFound" | "notACaller" };

export type ListedNotes = { readonly kind: "notes"; readonly notes: readonly Note[]; readonly left: number } | { readonly kind: "notFound" | "notACaller" };

export type DecidedNote = { readonly kind: "decided" | "alreadyDecided"; readonly note: number } | { readonly kind: "removed" | "notFound" };

export interface NoteStore {
  revision(): string;
  decide(project: number, note: number, nowMilliseconds: number): DecidedNote;
  list(caller: NoteCaller, after: number | null, most: number): ListedNotes;
  add(caller: NoteCaller, note: NewNote, mostOfBot: number, nowMilliseconds: number): AddedNote;
  remove(caller: NoteCaller, note: number, nowMilliseconds: number): RemovedNote;
}
