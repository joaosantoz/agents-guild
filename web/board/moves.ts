import { type BoardListAnswer, type CardLineView, type CardPlace, cardPlaces } from "../../contract/board.ts";

export type Move = { readonly place: CardPlace; readonly before: number | null };
export type Direction = "up" | "down" | "left" | "right";

type Lines = readonly CardLineView[];

const columnOf = (lines: Lines, place: CardPlace): Lines => lines.filter((line) => line.place === place);
const besideOf = (place: CardPlace, direction: "left" | "right") => cardPlaces[cardPlaces.indexOf(place) + (direction === "left" ? -1 : 1)];

// "shown" are the cards that the filter shows. Let go between the same ones, a card didn't move, also when hidden cards are there.
export function dropped(shown: Lines, number: number, place: CardPlace, before: number | null): Move | null {
  const card = shown.find((line) => line.number === number);
  if (!card || before === number) return null;
  if (place === "done") return card.place === "done" ? null : { place, before: null };
  if (card.place !== place) return { place, before };
  const column = columnOf(shown, place);
  const following = column[column.indexOf(card) + 1]?.number ?? null;
  return following === before ? null : { place, before };
}

// The board as it will be when the server moves this card. Done shows the newest first, and has no order of its own.
export function movedIn(list: BoardListAnswer, number: number, { place, before }: Move): BoardListAnswer {
  const card = list.lines.find((line) => line.number === number);
  if (!card) return list;
  const others = list.lines.filter((line) => line !== card);
  const at = others.findIndex((line) => line.number === before && line.place === place);
  const index = place === "done" ? 0 : (at + others.length + 1) % (others.length + 1);
  const doneCount = list.doneCount + Number(place === "done") - Number(card.place === "done");
  return { ...list, lines: others.toSpliced(index, 0, { ...card, place }), doneCount };
}

export function stepped(all: Lines, shown: Lines, number: number, direction: Direction): Move | null {
  const card = shown.find((line) => line.number === number);
  if (!card) return null;
  if (direction === "left" || direction === "right") {
    const place = besideOf(card.place, direction);
    return place ? { place, before: null } : null;
  }
  const column = columnOf(shown, card.place);
  const passed = column[column.indexOf(card) + (direction === "up" ? -1 : 1)];
  if (!passed || card.place === "done") return null;
  if (direction === "up") return { place: card.place, before: passed.number };
  const others = columnOf(all, card.place).filter((line) => line.number !== number);
  const next = others[others.findIndex((line) => line.number === passed.number) + 1];
  return { place: card.place, before: next?.number ?? null };
}

export function neighbour(shown: Lines, number: number, direction: Direction): number | null {
  const card = shown.find((line) => line.number === number);
  if (!card) return null;
  const column = columnOf(shown, card.place);
  const index = column.indexOf(card);
  if (direction === "up" || direction === "down") return column[index + (direction === "up" ? -1 : 1)]?.number ?? null;
  for (let place = besideOf(card.place, direction); place; place = besideOf(place, direction)) {
    const next = columnOf(shown, place);
    const found = next[Math.min(index, next.length - 1)];
    if (found) return found.number;
  }
  return null;
}
