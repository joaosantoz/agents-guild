import type { NoteChangesAnswer, NoteListAnswer, RestoredNoteAnswer, SavedNoteAnswer } from "../../contract/notes.ts";
import type { NotesPage } from "../core/team/notes-page.ts";
import { failure, failures } from "./answers.ts";
import type { Answer, Route } from "./routes.ts";

const done: Answer = { status: 204 };
const projectNotFound = failure(404, "project_not_found", "This project doesn't exist.");
const noteNotFound = failure(404, "note_not_found", "This note doesn't exist.");
const noteRemoved = failure(409, "note_removed", "This note was removed, so it can't become a decision.");

const noteChanged = failure(409, "note_changed", "This note changed after you read it. Nothing was saved. Read it again.");

const idIn = (text = ""): number | null => (/^[1-9]\d{0,14}$/.test(text) ? Number(text) : null);

function read(page: NotesPage, project: number, given: string | null): Answer {
  const after = idIn(given ?? "");
  if (given !== null && after === null) return failure(400, "invalid_place", "This isn't the number of a note.");
  const listed = page.list(project, after);
  if (listed.kind === "notes") return { status: 200, body: { notes: listed.notes, left: listed.left } satisfies NoteListAnswer };
  return listed.kind === "notFound" ? noteNotFound : projectNotFound;
}

function readChanges(page: NotesPage, project: number, given: string | null): Answer {
  const before = idIn(given ?? "");
  if (given !== null && before === null) return failure(400, "invalid_place", "This isn't the number of a change.");
  const listed = page.changes(project, before);
  return listed.kind === "changes" ? { status: 200, body: { changes: listed.changes, left: listed.left } satisfies NoteChangesAnswer } : projectNotFound;
}

function save(page: NotesPage, project: number, body: unknown): Answer {
  const { text, isDecision }: Readonly<Record<string, unknown>> = typeof body === "object" && body !== null ? { ...body } : {};
  if (typeof text !== "string" || typeof isDecision !== "boolean") return failures.invalidBody;
  const added = page.add(project, text, isDecision);
  if (added.kind === "textRefused") return failure(400, "text_refused", added.problem);
  if (added.kind === "added") return { status: 201, body: { kind: "saved", note: added.note } satisfies SavedNoteAnswer };
  if (added.kind === "alreadyThere") return { status: 200, body: { kind: "alreadyThere", note: added.note } satisfies SavedNoteAnswer };
  return projectNotFound;
}

function noteRoute(action: string, answer: (project: number, note: number, body: unknown) => Answer): Route {
  return {
    method: "POST",
    pattern: `/api/notes/:project/:note/${action}`,
    answer: ({ parameters, body }) => {
      const [project, note] = [idIn(parameters["project"]), idIn(parameters["note"])];
      return project && note ? answer(project, note, body) : noteNotFound;
    },
  };
}

export function noteRoutes(page: NotesPage): readonly Route[] {
  return [
    {
      method: "GET",
      pattern: "/api/notes/:project",
      answer: ({ parameters, query }) => {
        const project = idIn(parameters["project"]);
        return project ? read(page, project, query.get("after")) : projectNotFound;
      },
    },
    {
      method: "GET",
      pattern: "/api/notes/:project/changes",
      answer: ({ parameters, query }) => {
        const project = idIn(parameters["project"]);
        return project ? readChanges(page, project, query.get("before")) : projectNotFound;
      },
    },
    {
      method: "POST",
      pattern: "/api/notes/:project",
      answer: ({ parameters, body }) => {
        const project = idIn(parameters["project"]);
        return project ? save(page, project, body) : projectNotFound;
      },
    },
    noteRoute("decide", (project, note, body) => {
      const { text }: Readonly<Record<string, unknown>> = typeof body === "object" && body !== null ? { ...body } : {};
      if (typeof text !== "string") return failures.invalidBody;
      return { decided: done, alreadyDecided: done, removed: noteRemoved, textChanged: noteChanged, notFound: noteNotFound }[page.decide(project, note, text).kind];
    }),
    noteRoute("restore", (project, note) => {
      const restored = page.restore(project, note);
      if (restored.kind === "alreadyThere") return { status: 200, body: { kind: "alreadyThere", note: restored.note } satisfies RestoredNoteAnswer };
      return restored.kind === "restored" || restored.kind === "notRemoved" ? { status: 200, body: { kind: "restored", note } satisfies RestoredNoteAnswer } : noteNotFound;
    }),
    noteRoute("remove", (project, note) => {
      const { kind } = page.remove(project, note);
      return kind === "removed" || kind === "alreadyRemoved" ? done : noteNotFound;
    }),
  ];
}
