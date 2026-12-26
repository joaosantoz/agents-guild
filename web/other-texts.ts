import { touched } from "./board/draft.ts";
import type { KeptField } from "./board/model.ts";
import type { CardText } from "./kept-texts.ts";

// One field of a text that another tab kept. A place with only one field has no name.
export type OtherPart = { readonly name: string | null; readonly text: string };

const textFields = ["title", "details", "doneWhen"] as const;
export type CardTexts = Readonly<Partial<Record<KeptField, string>>>;

export function textsOfCard({ draft, comment, reason, missing, answer }: CardText): CardTexts {
  const changed = draft ? touched(draft) : [];
  const fields = textFields.flatMap((name) => (draft && changed.includes(name) ? [[name, draft.values[name]]] : []));
  return Object.fromEntries([...fields, ["comment", comment], ["reason", reason], ["missing", missing], ["answer", answer.text]].filter(([, text]) => text?.trim()));
}

// Without this field. Null when no text is left, because nobody writes a priority or a type.
export function withoutField(text: CardText, name: KeptField): CardText | null {
  const { draft } = text;
  const next: CardText = {
    ...text,
    draft: draft && (name === "title" || name === "details" || name === "doneWhen") ? { ...draft, values: { ...draft.values, [name]: draft.base[name] }, base: { ...draft.base }, changedUnder: draft.changedUnder.filter((other) => other !== name) } : draft,
    ...((name === "comment" || name === "reason" || name === "missing") && { [name]: "" }),
    ...(name === "comment" && { sentComment: null }),
    ...(name === "answer" && { answer: { text: "", question: null }, sentToBot: null }),
  };
  return Object.keys(textsOfCard(next)).length ? next : null;
}

// Only what the user doesn't have in the fields already.
export const partsOf = (names: Readonly<Record<string, string | null>>, other: Readonly<Record<string, unknown>>, own: Readonly<Record<string, unknown>>): readonly OtherPart[] =>
  Object.entries(names).flatMap(([field, name]) => {
    const text = other[field];
    return typeof text === "string" && text.trim() && text !== own[field] ? [{ name, text }] : [];
  });
