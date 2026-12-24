import type { KeptDraft } from "../drafts.ts";
import type { Quoted } from "../quote.ts";

export type Draft = { readonly text: string; readonly id: string; readonly quote: Quoted | null };

export function createRoomDraft({ first, keep, drop }: KeptDraft, newId: () => string, onDraft: (draft: Draft) => void) {
  let draft: Draft = { text: first.text, id: first.request ?? newId(), quote: first.quote ?? null };

  const show = (next: Draft) => {
    draft = next;
    onDraft(next);
  };

  const change = (text: string, quote: Quoted | null) => {
    show({ text, id: newId(), quote });
    keep({ text, request: draft.id, ...(quote && { quote }) });
  };

  return {
    first: draft,
    write: (text: string): void => {
      if (text !== draft.text) change(text, draft.quote);
    },
    reply: (quote: Quoted | null): void => change(draft.text, quote),
    saved: (sent: Draft): void => {
      if (draft.id !== sent.id) return;
      drop();
      show({ text: "", id: newId(), quote: null });
    },
  };
}
