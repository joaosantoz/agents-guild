import type { CommandNote, NoteChangeView } from "../../contract/notes.ts";
import type { NoteRequests, Sent } from "./requests.ts";

export type NoteList = { readonly notes: readonly CommandNote[]; readonly left: number; readonly isRead: boolean; readonly problem: string | null };

export const unreadList: NoteList = { notes: [], left: 0, isRead: false, problem: null };

type Part<Item> = { readonly items: readonly Item[]; readonly left: number };
export type PartList<Item> = Part<Item> & { readonly isRead: boolean; readonly problem: string | null };

// The parts that are shown are read again one after the other, because a new line moves the limits of each part.
export function createPartList<Item extends { readonly id: number }>(readPart: (last: number | null) => Promise<Sent<Part<Item>>>, problem: string, onList: (list: PartList<Item>) => void) {
  let shown: PartList<Item> = { items: [], left: 0, isRead: false, problem: null };
  let parts = 1;
  let work: Promise<void> = Promise.resolve();
  let isRefreshAsked = false;

  async function partAfter({ items }: Part<Item>): Promise<Part<Item>> {
    const sent = await readPart(items.at(-1)?.id ?? null);
    if (sent.kind === "refused") throw new Error(sent.message);
    return { items: [...items, ...sent.answer.items], left: sent.answer.left };
  }

  async function firstParts(): Promise<Part<Item>> {
    let read = await partAfter({ items: [], left: 0 });
    for (let part = 1; part < parts && read.left > 0; part += 1) read = await partAfter(read);
    return read;
  }

  function inTurn(change: () => Promise<Part<Item>>): Promise<void> {
    work = work.then(async () => {
      try {
        shown = { ...(await change()), isRead: true, problem: null };
      } catch {
        shown = { ...shown, problem };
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

export const createNoteList = ({ list }: Pick<NoteRequests, "list">, onList: (list: NoteList) => void) =>
  createPartList(
    async (last) => {
      const sent = await list(last);
      return sent.kind === "done" ? { kind: "done", answer: { items: sent.answer.notes, left: sent.answer.left } } : sent;
    },
    "The notes couldn't be read. Try again.",
    ({ items, ...rest }: PartList<CommandNote>) => onList({ notes: items, ...rest }),
  );

export const createChangeList = ({ changes }: Pick<NoteRequests, "changes">, onList: (list: PartList<NoteChangeView>) => void) =>
  createPartList(
    async (last) => {
      const sent = await changes(last);
      return sent.kind === "done" ? { kind: "done", answer: { items: sent.answer.changes, left: sent.answer.left } } : sent;
    },
    "The changes couldn't be read. Try again.",
    onList,
  );
