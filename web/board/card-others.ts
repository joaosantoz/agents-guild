import { computed } from "vue";
import { useOtherTexts } from "../kept-others.ts";
import { cardName, cardTextIn } from "../kept-texts.ts";
import { textsOfCard, withoutField } from "../other-texts.ts";
import type { KeptField, Opened } from "./model.ts";

export type CardOthers = ReturnType<typeof useCardOthers>;

// The texts of this card in other tabs, one line for each field.
export function useCardOthers(team: string, card: Opened) {
  const { others, change } = useOtherTexts(team, cardName(card.card.project, card.number));
  // The fields as they opened, so a line doesn't come and go while the user writes.
  const { title, details, doneWhen } = card.draft.values;
  const own: Readonly<Partial<Record<KeptField, string>>> = { title, details, doneWhen, comment: card.comment, reason: card.reason, missing: card.missing, answer: card.answer.text };
  const all = computed(() =>
    others.value.flatMap((other) => {
      const text = cardTextIn(other.content);
      return text ? [{ other, text, texts: textsOfCard(text) }] : [];
    }),
  );
  return {
    of: (field: KeptField) =>
      all.value.flatMap(({ other, text, texts }) => {
        const words = texts[field];
        return words === undefined || words === own[field] ? [] : [{ slot: other.slot, at: text.writtenAt[field] ?? 0, text: words, discard: () => change(other, withoutField(text, field)) }];
      }),
  };
}
