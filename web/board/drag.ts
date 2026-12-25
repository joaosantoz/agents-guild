import { type CardPlace, cardPlaces } from "../../contract/board.ts";

export type Point = { readonly x: number; readonly y: number };
export type Box = { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
export type CardBox = { readonly number: number; readonly top: number; readonly height: number };
// "top" is where its first card is, or would be. The cards are only the ones that the filter shows.
export type ColumnBox = { readonly place: CardPlace; readonly left: number; readonly right: number; readonly top: number; readonly cards: readonly CardBox[] };
export type Held = { readonly number: number; readonly from: CardPlace; readonly height: number };
export type Spot = { readonly place: CardPlace; readonly index: number; readonly before: number | null };
export type Sample = Point & { readonly at: number };

export const gap = 8;
const beginsAfter = 4;
const nearEdge = 40;
const speedWindow = 100;
const mostLean = 2;

export const hasBegun = (from: Point, to: Point): boolean => Math.hypot(to.x - from.x, to.y - from.y) >= beginsAfter;
export const isIn = ({ x, y }: Point, { left, top, right, bottom }: Box): boolean => x >= left && x <= right && y >= top && y <= bottom;

const othersOf = ({ cards }: ColumnBox, held: Held) => cards.filter(({ number }) => number !== held.number);
const awayFrom = (x: number, { left, right }: ColumnBox) => Math.max(left - x, x - right, 0);

// Where the card goes when its middle is here, or null outside of the columns. Between two columns the nearest one counts.
export function spotOf(columns: readonly ColumnBox[], area: Box, held: Held, middle: Point): Spot | null {
  if (!isIn(middle, area)) return null;
  const column = columns.toSorted((one, other) => awayFrom(middle.x, one) - awayFrom(middle.x, other))[0];
  if (!column) return null;
  // The app chooses the place in Done, and a card that is already there has nothing to change.
  if (column.place === "done") return held.from === "done" ? null : { place: "done", index: 0, before: null };
  const others = othersOf(column, held);
  const index = others.filter(({ top, height }) => middle.y > top + height / 2).length;
  return { place: column.place, index, before: others[index]?.number ?? null };
}

export const isSameSpot = (one: Spot | null, other: Spot | null): boolean => one?.place === other?.place && one?.index === other?.index;

// How far each card goes down to make room, or up to close the space that the card left. The others stay.
export function roomFor(columns: readonly ColumnBox[], held: Held, spot: Spot | null): ReadonlyMap<number, number> {
  const step = held.height + gap;
  const shifts = columns
    .filter(({ place }) => place === held.from || place === spot?.place)
    .flatMap((column) => {
      const own = column.cards.findIndex(({ number }) => number === held.number);
      return othersOf(column, held).map(({ number }, index) => {
        const closes = own >= 0 && index >= own ? step : 0;
        const opens = column.place === spot?.place && index >= spot.index ? step : 0;
        return [number, opens - closes] as const;
      });
    });
  return new Map(shifts.filter(([, shift]) => shift !== 0));
}

// The top of the outline.
export function topOf(columns: readonly ColumnBox[], held: Held, { place, index }: Spot): number {
  const column = columns.find((one) => one.place === place);
  if (!column) return 0;
  const before = othersOf(column, held).slice(0, index);
  return before.reduce((top, { height }) => top + height + gap, column.cards[0]?.top ?? column.top);
}

// The side whose edge is near, before or after it.
export function edgeOf(at: number, start: number, end: number): -1 | 0 | 1 {
  if (Math.abs(at - start) < nearEdge) return -1;
  return Math.abs(at - end) < nearEdge ? 1 : 0;
}

// The speed of the hand in the last moments, in pixels in a second. A hand that stopped before it let go has none.
export function speedOf(samples: readonly Sample[], now: number): { readonly right: number; readonly down: number } {
  const recent = samples.filter(({ at }) => now - at < speedWindow);
  const [first, last] = [recent[0], recent.at(-1)];
  if (!first || !last || last.at === first.at) return { right: 0, down: 0 };
  const seconds = (last.at - first.at) / 1000;
  return { right: (last.x - first.x) / seconds, down: (last.y - first.y) / seconds };
}

export const leanOf = (speed: number): number => Math.min(mostLean, Math.max(-mostLean, speed / 400));

export const placeIn = (text: string | undefined): CardPlace | null => cardPlaces.find((place) => place === text) ?? null;
