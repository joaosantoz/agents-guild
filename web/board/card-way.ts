export type CardPlaceOnWay = { readonly project: number; readonly number: number };

const isSame = (one: CardPlaceOnWay, other: CardPlaceOnWay): boolean => one.project === other.project && one.number === other.number;

// The cards that led to the present one. A card that is already there isn't added again: the way goes back to it.
export function wayTo<Step extends CardPlaceOnWay>(way: readonly Step[], present: Step, next: CardPlaceOnWay): readonly Step[] {
  if (isSame(present, next)) return way;
  const at = way.findIndex((step) => isSame(step, next));
  return at < 0 ? [...way, present] : way.slice(0, at);
}

// The window shows the last one, so what the others wrote is kept with each card.
export const nameOfCard = ({ project, number }: CardPlaceOnWay): string => `${project} ${number}`;
