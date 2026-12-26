export type NoteAction =
  | { readonly kind: "listNotes"; readonly after: number | null }
  | { readonly kind: "addNote"; readonly text: string }
  | { readonly kind: "listRemovedNotes" }
  | { readonly kind: "editNote"; readonly note: number; readonly text: string }
  | { readonly kind: "removeNote"; readonly note: number }
  | { readonly kind: "restoreNote"; readonly note: number };

export type NoteAuthor = { readonly kind: "user" } | { readonly kind: "bot"; readonly name: string; readonly isRemoved: boolean };

export type CommandNote = {
  readonly id: number;
  readonly text: string;
  readonly author: NoteAuthor;
  // Only when the last edit is of another bot, because the text isn't of the author then.
  readonly editedBy?: NoteAuthor;
  readonly isDecision: boolean;
  readonly createdAtMilliseconds: number;
};

export type RemovedCommandNote = CommandNote & { readonly removedBy: NoteAuthor; readonly removedAtMilliseconds: number };

export type NoteAnswer =
  | { readonly kind: "removedNotes"; readonly notes: readonly RemovedCommandNote[] }
  | { readonly kind: "notes"; readonly notes: readonly CommandNote[]; readonly left: number }
  | { readonly kind: "noteAdded" | "noteAlreadyThere" | "noteRemoved" | "noteAlreadyRemoved" | "noteEdited" | "noteAlreadyEdited" | "noteRestored" | "noteAlreadyActive"; readonly note: number };

export type NoteListAnswer = { readonly notes: readonly CommandNote[]; readonly left: number };

// The newest first. `before` and `after` are texts, and `after` is only of an edit.
// `decidedAs` is only of a removal that made the note a decision: the number of that decision, also when it was removed later.
export type NoteChangeView = { readonly id: number; readonly note: number; readonly kind: "edited" | "removed" | "restored"; readonly by: NoteAuthor; readonly before: string; readonly after: string | null; readonly atMilliseconds: number; readonly decidedAs?: number };

export type NoteChangesAnswer = { readonly changes: readonly NoteChangeView[]; readonly left: number };

export type NewNoteRequest = { readonly text: string; readonly isDecision: boolean };

// The text that the page showed.
export type DecideNoteRequest = { readonly text: string };

export type SavedNoteAnswer = { readonly kind: "saved" | "alreadyThere"; readonly note: number };

// "restored" also when the note was already active. "alreadyThere" changed nothing, and `note` is another active one with the same text.
export type RestoredNoteAnswer = { readonly kind: "restored" | "alreadyThere"; readonly note: number };
