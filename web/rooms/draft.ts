import type { KeptDraft } from "../drafts.ts";
import type { DraftImage } from "../images/attached.ts";
import type { Quoted } from "../quote.ts";

export type Draft = { readonly text: string; readonly id: string; readonly quote: Quoted | null; readonly images: readonly DraftImage[] };

export function createRoomDraft({ first, keep, drop }: KeptDraft, newId: () => string, onDraft: (draft: Draft) => void) {
  let draft: Draft = { text: first.text, id: first.request ?? newId(), quote: first.quote ?? null, images: first.images ?? [] };

  const show = (next: Draft) => {
    draft = next;
    onDraft(next);
  };

  const keepNow = () => keep({ text: draft.text, request: draft.id, ...(draft.quote && { quote: draft.quote }), ...(draft.images.length && { images: draft.images }) });

  const change = (changes: Partial<Omit<Draft, "id">>) => {
    show({ ...draft, ...changes, id: newId() });
    keepNow();
  };

  return {
    first: draft,
    write: (text: string): void => {
      if (text !== draft.text) change({ text });
    },
    reply: (quote: Quoted | null): void => change({ quote }),
    // The same images with another mark are the same message.
    attach: (images: readonly DraftImage[]): void => {
      if (images.map(({ id }) => id).join() !== draft.images.map(({ id }) => id).join()) return change({ images });
      show({ ...draft, images });
      keepNow();
    },
    saved: (sent: Draft): void => {
      if (draft.id !== sent.id) return;
      drop();
      show({ text: "", id: newId(), quote: null, images: [] });
    },
  };
}
