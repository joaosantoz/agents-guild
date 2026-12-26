export type NoteCaller = { readonly kind: "user"; readonly project: number } | { readonly kind: "session"; readonly session: number };

export type NoteAuthor = { readonly kind: "user" } | { readonly kind: "bot"; readonly name: string; readonly isRemoved: boolean };

export type Note = {
  readonly id: number;
  readonly text: string;
  readonly author: NoteAuthor;
  // Only when the last edit is of another bot, because the text isn't of the author then.
  readonly editedBy?: NoteAuthor;
  readonly isDecision: boolean;
  readonly createdAtMilliseconds: number;
};

export type NewNote = { readonly text: string; readonly sameAs: string; readonly isDecision: boolean };

export type AddedNote =
  | { readonly kind: "added" | "alreadyThere"; readonly note: number }
  | { readonly kind: "tooMany"; readonly active: number }
  | { readonly kind: "removedByUser" | "notACaller" | "onlyUserDecides" };

export type RemovedNote = { readonly kind: "removed" | "alreadyRemoved" | "decision" | "notYours" | "notFound" | "notACaller" };

export type EditedNote =
  | { readonly kind: "edited" | "same" | "removed" | "removedByUser" | "decision" | "notYours" | "notFound" | "notACaller" }
  | { readonly kind: "alreadyThere"; readonly note: number };

export type RestoredNote =
  | { readonly kind: "restored" | "notRemoved" | "removedByUser" | "decision" | "notYours" | "notFound" | "notACaller" }
  | { readonly kind: "alreadyThere"; readonly note: number }
  | { readonly kind: "tooMany"; readonly active: number };

export type RemovedByBot = Note & { readonly removedBy: NoteAuthor; readonly removedAtMilliseconds: number };

export type NoteChange = {
  readonly id: number;
  readonly note: number;
  readonly kind: "edited" | "removed" | "restored";
  readonly by: NoteAuthor;
  readonly before: string;
  // Only of an edit.
  readonly after: string | null;
  readonly atMilliseconds: number;
  // Only of a removal that made the note a decision: the number of that decision, also when it was removed later.
  readonly decidedAs?: number;
};

export type NoteChanges = { readonly kind: "changes"; readonly changes: readonly NoteChange[]; readonly left: number } | { readonly kind: "notFound" };

export type ListedNotes = { readonly kind: "notes"; readonly notes: readonly Note[]; readonly left: number } | { readonly kind: "notFound" | "notACaller" };

export type DecidedNote = { readonly kind: "decided" | "alreadyDecided"; readonly note: number } | { readonly kind: "removed" | "textChanged" | "notFound" };

export interface NoteStore {
  revision(): string;
  // `seen` is the text that the user saw, because a bot can edit the note meanwhile.
  decide(project: number, note: number, seen: string | null, nowMilliseconds: number): DecidedNote;
  list(caller: NoteCaller, after: number | null, most: number): ListedNotes;
  add(caller: NoteCaller, note: NewNote, mostOfBot: number, nowMilliseconds: number): AddedNote;
  remove(caller: NoteCaller, note: number, nowMilliseconds: number): RemovedNote;
  edit(caller: NoteCaller & { readonly kind: "session" }, note: number, text: Pick<NewNote, "text" | "sameAs">, nowMilliseconds: number): EditedNote;
  restore(caller: NoteCaller, note: number, mostOfBot: number, nowMilliseconds: number): RestoredNote;
  // What bots removed, the last one first. What the user removed isn't there.
  removedByBots(caller: NoteCaller, most: number): readonly RemovedByBot[] | null;
  changes(project: number, before: number | null, most: number): NoteChanges;
}
