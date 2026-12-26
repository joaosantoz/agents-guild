import assert from "node:assert/strict";
import test from "node:test";
import { holdLine } from "../web/holding.ts";
import { type Box, findRead, type Look } from "../web/reading-line.ts";

// A text with `inLine` letters in each line of 20 px, a picture, or what has other places inside.
type Place = { readonly letters?: number; readonly height?: number; readonly parts?: readonly Place[]; isGone?: boolean; readonly isBeside?: boolean };
const line = 20;
const paragraph = (letters: number): Place => ({ parts: [{ letters }] });

function page(places: readonly Place[], scrollTop: number) {
  let inLine = 50;
  const area = { scrollTop, getBoundingClientRect: () => ({ top: 100 }), querySelectorAll: () => places.map((place) => ({ isConnected: true, getBoundingClientRect: () => ({ top: topOf(place) }) })) };
  const heightOf = ({ letters = 0, height = 0, parts = [] }: Place): number => (letters ? Math.ceil(letters / inLine) * line : height + parts.reduce((sum, part) => sum + heightOf(part), 0));
  const tops = () => {
    const known = new Map<Place, number>();
    const put = (list: readonly Place[], from: number) => list.reduce((top, place) => {
      known.set(place, top);
      put(place.parts ?? [], top);
      return top + heightOf(place);
    }, from);
    put(places, 100 - area.scrollTop);
    return known;
  };
  const topOf = (place: Place): number => tops().get(place) ?? 0;
  const boxOf = (place: Place): Box | null => (place.isBeside || !heightOf(place) ? null : { top: topOf(place), height: heightOf(place) });
  const look: Look<Place> = {
    boxOf,
    partsOf: ({ parts = [] }) => parts,
    lettersOf: ({ letters = 0 }) => letters,
    // Each seventh letter isn't drawn.
    letterBox: (place, letter) => (letter % 7 === 3 ? null : { top: topOf(place) + Math.floor(letter / inLine) * line, height: line }),
    isThere: ({ isGone = false }) => !isGone,
  };
  return {
    area,
    topOf,
    letterTop: (place: Place, letter: number) => topOf(place) + Math.floor(letter / inLine) * line,
    hold: () => holdLine(area, (y) => findRead(look, places, y)),
    widen: (letters: number) => (inLine = letters),
  };
}

test("the letter of the reading line stays, in a paragraph larger than the view, at its end and back at the first width", () => {
  for (const scrollTop of [40, 700, 1480, 1960]) {
    const long: Place = { letters: 4000 };
    const { area, hold, widen, letterTop } = page([{ parts: [paragraph(100), { parts: [long] }, paragraph(3000)] }], scrollTop);
    const letter = Math.ceil((scrollTop + 80 - 40 + 1) / line - 1) * 50;
    const isInLong = letter < 4000;
    const moved = hold();
    const before = letterTop(long, letter);
    for (const inLine of [30, 20, 45, 50]) {
      widen(inLine);
      area.scrollTop += moved();
      if (isInLong) assert.ok(Math.abs(letterTop(long, letter) - before) <= line, `from ${scrollTop}, ${inLine} letters: ${letterTop(long, letter)}, before ${before}`);
    }
    assert.equal(area.scrollTop, scrollTop, "back at the first width");
  }
});

test("a picture keeps the same part of its height, and what is beside the text isn't held", () => {
  const picture: Place = { height: 600 };
  const { area, hold, widen, topOf } = page([{ parts: [paragraph(1000), { parts: [{ letters: 10, isBeside: true }, picture] }] }], 600);
  const before = topOf(picture);
  const moved = hold();
  widen(25);
  area.scrollTop += moved();
  assert.equal(topOf(picture), before);
});

test("a text that left the page leaves its entry held, and the top of a list stays the top", () => {
  const long: Place = { letters: 4000 };
  const { area, hold, widen } = page([{ parts: [long] }, paragraph(100)], 500);
  const moved = hold();
  long.isGone = true;
  widen(25);
  assert.equal(typeof moved(), "number");
  area.scrollTop = 0;
  assert.equal(hold()(), 0);
});
