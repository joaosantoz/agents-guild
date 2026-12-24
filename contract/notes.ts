export type NoteAction =
  | { readonly kind: "listNotes"; readonly after: number | null }
  | { readonly kind: "addNote"; readonly text: string }
  | { readonly kind: "removeNote"; readonly note: number };

export type CommandNote = {
  readonly id: number;
  readonly text: string;
  readonly author: { readonly kind: "user" } | { readonly kind: "bot"; readonly name: string; readonly isRemoved: boolean };
  readonly isDecision: boolean;
  readonly createdAtMilliseconds: number;
};

export type NoteAnswer =
  | { readonly kind: "notes"; readonly notes: readonly CommandNote[]; readonly left: number }
  | { readonly kind: "noteAdded" | "noteAlreadyThere" | "noteRemoved" | "noteAlreadyRemoved"; readonly note: number };

export type NoteListAnswer = { readonly notes: readonly CommandNote[]; readonly left: number };

export type NewNoteRequest = { readonly text: string; readonly isDecision: boolean };

export type SavedNoteAnswer = { readonly kind: "saved" | "alreadyThere"; readonly note: number };
