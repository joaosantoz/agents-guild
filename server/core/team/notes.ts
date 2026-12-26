import type { EditedNote, Note, NoteCaller, NoteStore, RemovedByBot, RestoredNote } from "../ports/notes.ts";

export type NoteAction =
  | { readonly kind: "listNotes"; readonly after: number | null }
  | { readonly kind: "addNote"; readonly text: string }
  | { readonly kind: "listRemovedNotes" }
  | { readonly kind: "editNote"; readonly note: number; readonly text: string }
  | { readonly kind: "removeNote"; readonly note: number }
  | { readonly kind: "restoreNote"; readonly note: number };

export type NoteAnswer =
  | { readonly kind: "notes"; readonly notes: readonly Note[]; readonly left: number }
  | { readonly kind: "removedNotes"; readonly notes: readonly RemovedByBot[] }
  | { readonly kind: "noteAdded" | "noteAlreadyThere" | "noteRemoved" | "noteAlreadyRemoved" | "noteEdited" | "noteAlreadyEdited" | "noteRestored" | "noteAlreadyActive"; readonly note: number }
  | { readonly kind: "refused"; readonly reason: string };

export const longestNote = 300;
export const mostNotesOfBot = 50;
export const mostListed = 50;

const refusedCharacters = /[\p{Cc}\p{Cs}\p{Bidi_Control}\u2028\u2029]/u;
const uncompared = /[\s\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu;

export const comparedText = (text: string): string => text.normalize("NFKC").toLowerCase().normalize("NFKC").replaceAll(uncompared, "");

export function problemWithNote(text: string): string | null {
  if (refusedCharacters.test(text)) return "A note is one line, without tabs, control characters or characters that change the direction of the text.";
  if (comparedText(text) === "") return "The note is empty.";
  const { length } = [...text];
  return length > longestNote ? `The note has ${length} characters, and the limit is ${longestNote}.` : null;
}

const refused = (reason: string): NoteAnswer => ({ kind: "refused", reason: `${reason} Nothing was saved.` });
const noNote = (note: number | null): NoteAnswer => ({ kind: "refused", reason: `There is no note ${note} in this project.` });

const unchanged = (reason: string): NoteAnswer => ({ kind: "refused", reason: `${reason} Nothing was changed.` });

type Refused = Exclude<EditedNote["kind"] | RestoredNote["kind"], "edited" | "same" | "restored" | "notRemoved" | "alreadyThere" | "tooMany" | "notFound" | "notACaller" | "removed">;
const refusals: Readonly<Record<Refused, string>> = {
  decision: "This note is a decision of the user, so only the user changes it.",
  notYours: "Without the permission to organize the team, a bot changes only its own notes, and brings back only what it removed. Only the user gives the permission, on the page.",
  removedByUser: "The user removed a note with this text, so a bot can't bring it back.",
};

export function createNoteCommand(store: NoteStore, now: () => number, team: string): (session: number, action: NoteAction) => NoteAnswer | null {
  function add(caller: NoteCaller, given: string): NoteAnswer | null {
    const text = given.trim();
    const problem = problemWithNote(text);
    if (problem) return refused(problem);
    const added = store.add(caller, { text, sameAs: comparedText(text), isDecision: false }, mostNotesOfBot, now());
    if (added.kind === "added") return { kind: "noteAdded", note: added.note };
    if (added.kind === "alreadyThere") return { kind: "noteAlreadyThere", note: added.note };
    if (added.kind === "removedByUser") return refused("The user removed a note with this text, so a bot can't add it again.");
    if (added.kind === "tooMany") return { kind: "refused", reason: `You have ${added.active} active notes, and the limit is ${mostNotesOfBot}. Nothing was saved.\nTo find an old one of yours, run: ${team} note list\nTo remove it, run: ${team} note remove NOTE` };
    return null;
  }

  function edit(caller: NoteCaller & { readonly kind: "session" }, note: number, given: string): NoteAnswer | null {
    const text = given.trim();
    const problem = problemWithNote(text);
    if (problem) return refused(problem);
    const edited = store.edit(caller, note, { text, sameAs: comparedText(text) }, now());
    if (edited.kind === "notACaller") return null;
    if (edited.kind === "edited") return { kind: "noteEdited", note };
    if (edited.kind === "same") return { kind: "noteAlreadyEdited", note };
    if (edited.kind === "notFound") return noNote(note);
    if (edited.kind === "alreadyThere") return unchanged(`Note ${edited.note} already says this.`);
    if (edited.kind === "removed") return { kind: "refused", reason: `Note ${note} was removed. Nothing was changed.\nTo bring back a note that a bot removed, run: ${team} note restore ${note}` };
    return unchanged(refusals[edited.kind]);
  }

  function restore(caller: NoteCaller & { readonly kind: "session" }, note: number): NoteAnswer | null {
    const restored = store.restore(caller, note, mostNotesOfBot, now());
    if (restored.kind === "notACaller") return null;
    if (restored.kind === "restored") return { kind: "noteRestored", note };
    if (restored.kind === "notRemoved") return { kind: "noteAlreadyActive", note };
    if (restored.kind === "notFound") return noNote(note);
    if (restored.kind === "alreadyThere") return unchanged(`Note ${restored.note} already says this.`);
    if (restored.kind === "tooMany") return unchanged(`The author of the note has ${restored.active} active notes, and the limit is ${mostNotesOfBot}.`);
    return unchanged(refusals[restored.kind]);
  }

  return (session, action) => {
    const caller = { kind: "session", session } as const;
    if (action.kind === "addNote") return add(caller, action.text);
    if (action.kind === "listNotes") {
      const listed = store.list(caller, action.after, mostListed);
      if (listed.kind === "notes") return listed;
      return listed.kind === "notFound" ? noNote(action.after) : null;
    }
    if (action.kind === "listRemovedNotes") {
      const notes = store.removedByBots(caller, mostListed);
      return notes && { kind: "removedNotes", notes };
    }
    if (action.kind === "editNote") return edit(caller, action.note, action.text);
    if (action.kind === "restoreNote") return restore(caller, action.note);
    const { kind } = store.remove(caller, action.note, now());
    if (kind === "notACaller") return null;
    if (kind === "notFound") return noNote(action.note);
    if (kind === "notYours" || kind === "decision") return unchanged(refusals[kind]);
    return { kind: kind === "removed" ? "noteRemoved" : "noteAlreadyRemoved", note: action.note };
  };
}
