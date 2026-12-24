import type { CommandNote, NoteListAnswer } from "../../contract/notes.ts";
import type { NoteRequests } from "./requests.ts";

export type NoteList = { readonly notes: readonly CommandNote[]; readonly left: number; readonly isRead: boolean; readonly problem: string | null };

export const unreadList: NoteList = { notes: [], left: 0, isRead: false, problem: null };

export function createNoteList({ list }: Pick<NoteRequests, "list">, onList: (list: NoteList) => void) {
  let shown = unreadList;
  let parts = 1;
  let work: Promise<void> = Promise.resolve();
  let isRefreshAsked = false;

  async function partAfter({ notes }: NoteListAnswer): Promise<NoteListAnswer> {
    const sent = await list(notes.at(-1)?.id ?? null);
    if (sent.kind === "refused") throw new Error(sent.message);
    return { notes: [...notes, ...sent.answer.notes], left: sent.answer.left };
  }

  async function firstParts(): Promise<NoteListAnswer> {
    let read = await partAfter({ notes: [], left: 0 });
    for (let part = 1; part < parts && read.left > 0; part += 1) read = await partAfter(read);
    return read;
  }

  function inTurn(change: () => Promise<NoteListAnswer>): Promise<void> {
    work = work.then(async () => {
      try {
        shown = { ...(await change()), isRead: true, problem: null };
      } catch {
        shown = { ...shown, problem: "The notes couldn't be read. Try again." };
      }
      onList(shown);
    });
    return work;
  }

  return {
    more: () =>
      inTurn(async () => {
        if (!shown.left) return shown;
        const read = await partAfter(shown);
        parts += 1;
        return read;
      }),
    refresh: (): Promise<void> => {
      if (isRefreshAsked) return work;
      isRefreshAsked = true;
      return inTurn(() => {
        isRefreshAsked = false;
        return firstParts();
      });
    },
  };
}
