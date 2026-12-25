import type { Note, NoteCaller, NoteStore } from "../ports/notes.ts";

export type NoteAction =
  | { readonly kind: "listNotes"; readonly after: number | null }
  | { readonly kind: "addNote"; readonly text: string }
  | { readonly kind: "removeNote"; readonly note: number };

export type NoteAnswer =
  | { readonly kind: "notes"; readonly notes: readonly Note[]; readonly left: number }
  | { readonly kind: "noteAdded" | "noteAlreadyThere" | "noteRemoved" | "noteAlreadyRemoved"; readonly note: number }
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

  return (session, action) => {
    const caller = { kind: "session", session } as const;
    if (action.kind === "addNote") return add(caller, action.text);
    if (action.kind === "listNotes") {
      const listed = store.list(caller, action.after, mostListed);
      if (listed.kind === "notes") return listed;
      return listed.kind === "notFound" ? noNote(action.after) : null;
    }
    const { kind } = store.remove(caller, action.note, now());
    if (kind === "notACaller") return null;
    if (kind === "notFound") return noNote(action.note);
    if (kind === "notYours") return { kind: "refused", reason: "A bot removes only its own notes. Nothing was changed." };
    return { kind: kind === "removed" ? "noteRemoved" : "noteAlreadyRemoved", note: action.note };
  };
}
