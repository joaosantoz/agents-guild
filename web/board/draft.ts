import type { CardDetailsView, CardPriority, CardType } from "../../contract/board.ts";

export type Fields = {
  readonly title: string;
  readonly details: string;
  readonly doneWhen: string;
  readonly priority: CardPriority | null;
  readonly cardKind: CardType | null;
};

export type Field = keyof Fields;

export type Draft = {
  readonly base: Fields;
  readonly values: Fields;
  readonly present: Fields;
  readonly version: number;
  readonly changedUnder: readonly Field[];
};

const names: readonly Field[] = ["title", "details", "doneWhen", "priority", "cardKind"];

export const fieldsOf = ({ title, details, doneWhen, priority, kind }: CardDetailsView): Fields => ({ title, details, doneWhen, priority, cardKind: kind });

export const draftOf = (card: CardDetailsView): Draft => ({ base: fieldsOf(card), values: fieldsOf(card), present: fieldsOf(card), version: card.version, changedUnder: [] });

export const touched = ({ base, values, present, changedUnder }: Draft): readonly Field[] =>
  names.filter((name) => values[name] !== (changedUnder.includes(name) ? present : base)[name]);

const picked = (from: Fields, fields: readonly Field[]): Partial<Fields> => Object.fromEntries(fields.map((name) => [name, from[name]]));

export const changesOf = (draft: Draft): Partial<Fields> => picked(draft.values, touched(draft));

export function followed(draft: Draft, card: CardDetailsView): Draft {
  if (card.version <= draft.version) return draft;
  const present = fieldsOf(card);
  const mine = touched(draft).filter((name) => draft.values[name] !== present[name]);
  const changedUnder = mine.filter((name) => present[name] !== draft.base[name] || draft.changedUnder.includes(name));
  const base = { ...present, ...picked(draft.base, changedUnder) };
  const values = { ...present, ...picked(draft.values, mine) };
  return { base, values, present, version: changedUnder.some((name) => present[name] !== draft.base[name]) ? draft.version : card.version, changedUnder };
}

export function seen(draft: Draft, card: CardDetailsView): Draft {
  const next = followed(draft, card);
  return { ...next, base: fieldsOf(card), version: card.version };
}

export const written = <Name extends Field>(draft: Draft, name: Name, value: Fields[Name]): Draft => ({ ...draft, values: { ...draft.values, [name]: value } });

export function taken(draft: Draft, name: Field, card: CardDetailsView): Draft {
  const present = fieldsOf(card);
  const changedUnder = draft.changedUnder.filter((other) => other !== name);
  const next = { ...draft, base: { ...draft.base, [name]: present[name] }, values: { ...draft.values, [name]: present[name] }, changedUnder };
  return changedUnder.length ? next : { ...next, version: card.version };
}
