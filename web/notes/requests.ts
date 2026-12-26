import type { CommandNote, DecideNoteRequest, NewNoteRequest, NoteChangesAnswer, NoteListAnswer, RestoredNoteAnswer, SavedNoteAnswer } from "../../contract/notes.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";

export type Sent<Answer> = { readonly kind: "done"; readonly answer: Answer } | { readonly kind: "refused"; readonly message: string };

const noAnswer = "The server didn't answer. It is safe to try again.";

async function request<Answer>(ask: Ask, path: string, body?: object): Promise<Sent<Answer>> {
  try {
    const response = await ask(`/api/notes/${path}`, body);
    const text = await response.text();
    const answer: unknown = text ? JSON.parse(text) : null;
    return response.ok ? { kind: "done", answer: answer as Answer } : { kind: "refused", message: (answer as ErrorAnswer).error.message };
  } catch {
    return { kind: "refused", message: noAnswer };
  }
}

export type NoteRequests = ReturnType<typeof noteRequests>;

export function noteRequests(ask: Ask, project: number) {
  return {
    list: (after: number | null) => request<NoteListAnswer>(ask, `${project}${after === null ? "" : `?after=${after}`}`),
    changes: (before: number | null) => request<NoteChangesAnswer>(ask, `${project}/changes${before === null ? "" : `?before=${before}`}`),
    save: (note: NewNoteRequest) => request<SavedNoteAnswer>(ask, `${project}`, note),
    decide: ({ id, text }: Pick<CommandNote, "id" | "text">) => request<null>(ask, `${project}/${id}/decide`, { text } satisfies DecideNoteRequest),
    remove: ({ id }: Pick<CommandNote, "id">) => request<null>(ask, `${project}/${id}/remove`, {}),
    restore: (note: number) => request<RestoredNoteAnswer>(ask, `${project}/${note}/restore`, {}),
  };
}
