import type { KeptDraft } from "../drafts.ts";

export type Draft = { readonly text: string; readonly id: string };

export function createRoomDraft({ first, keep, drop }: KeptDraft, newId: () => string, onDraft: (draft: Draft) => void) {
  let draft: Draft = { text: first.text, id: first.request ?? newId() };

  const show = (next: Draft) => {
    draft = next;
    onDraft(next);
  };

  return {
    first: draft,
    write: (text: string): void => {
      if (text === draft.text) return;
      show({ text, id: newId() });
      keep({ text, request: draft.id });
    },
    saved: (sent: Draft): void => {
      if (draft.id !== sent.id) return;
      drop();
      show({ text: "", id: newId() });
    },
  };
}
