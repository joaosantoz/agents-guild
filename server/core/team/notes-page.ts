import type { NoteStore } from "../ports/notes.ts";
import { comparedText, mostListed, mostNotesOfBot, problemWithNote } from "./notes.ts";

export function announcedNotes(store: NoteStore, onChange: () => void): NoteStore {
  const telling = <Value>(value: Value): Value => {
    onChange();
    return value;
  };
  return {
    ...store,
    add: (...given) => telling(store.add(...given)),
    decide: (...given) => telling(store.decide(...given)),
    remove: (...given) => telling(store.remove(...given)),
    edit: (...given) => telling(store.edit(...given)),
    restore: (...given) => telling(store.restore(...given)),
  };
}

const userOf = (project: number) => ({ kind: "user", project }) as const;

export type NotesPage = ReturnType<typeof createNotesPage>;

export function createNotesPage(store: NoteStore, now: () => number) {
  return {
    revision: (): string | null => {
      try {
        return store.revision();
      } catch {
        return null;
      }
    },
    list: (project: number, after: number | null) => store.list(userOf(project), after, mostListed),
    add: (project: number, given: string, isDecision: boolean) => {
      const text = given.trim();
      const problem = problemWithNote(text);
      if (problem) return { kind: "textRefused", problem } as const;
      const added = store.add(userOf(project), { text, sameAs: comparedText(text), isDecision }, mostNotesOfBot, now());
      if (added.kind !== "alreadyThere" || !isDecision) return added;
      const decided = store.decide(project, added.note, null, now());
      return decided.kind === "decided" ? ({ kind: "added", note: decided.note } as const) : added;
    },
    decide: (project: number, note: number, seen: string) => store.decide(project, note, seen, now()),
    changes: (project: number, before: number | null) => store.changes(project, before, mostListed),
    restore: (project: number, note: number) => store.restore(userOf(project), note, mostNotesOfBot, now()),
    remove: (project: number, note: number) => store.remove(userOf(project), note, now()),
  };
}
