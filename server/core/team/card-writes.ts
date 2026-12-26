import type { Card, CardWrite, NewCardChange } from "../ports/board.ts";

export const valuesOf = ({ title, details, doneWhen, place, isFixed, priority, kind, bot, createdBy, ideaOf }: Card): CardWrite["card"] => ({ title, details, doneWhen, place, isFixed, priority, kind, bot, createdBy, ideaOf });

export const written = (card: Card, changes: readonly NewCardChange[], parts: Partial<CardWrite>): CardWrite => ({ kind: "write", card: valuesOf(card), approval: "kept", isRemoved: false, order: null, changes, run: null, isReturn: false, ...parts });
