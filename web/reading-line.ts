import type { FindRead } from "./holding.ts";

export type Box = { readonly top: number; readonly height: number };
// How the text of the page is measured. A place without a box isn't drawn.
export type Look<Place> = {
  readonly boxOf: (place: Place) => Box | null;
  readonly partsOf: (place: Place) => Iterable<Place>;
  readonly lettersOf: (place: Place) => number;
  readonly letterBox: (place: Place, letter: number) => Box | null;
  readonly isThere: (place: Place) => boolean;
};

// The first letter that ends below `y`. The letters go down in order, and one that isn't drawn, as a second space, counts as the next one.
function firstLetter<Place>({ lettersOf, letterBox }: Look<Place>, place: Place, y: number): number | null {
  const count = lettersOf(place);
  const drawnFrom = (letter: number): { readonly letter: number; readonly box: Box } | null => {
    for (let next = letter; next < count; next += 1) {
      const box = letterBox(place, next);
      if (box) return { letter: next, box };
    }
    return null;
  };
  let [first, after] = [0, count];
  while (first < after) {
    const middle = Math.floor((first + after) / 2);
    const drawn = drawnFrom(middle);
    if (!drawn || drawn.box.top + drawn.box.height > y) after = middle;
    else first = drawn.letter + 1;
  }
  return drawnFrom(first)?.letter ?? null;
}

// What is at `y`, or the first thing below it: a letter, or something without text, as a picture, which keeps the same part of its height there.
export function findRead<Place>(look: Look<Place>, places: Iterable<Place>, y: number): ReturnType<FindRead> {
  for (const place of places) {
    const box = look.boxOf(place);
    if (!box || box.top + box.height <= y) continue;
    if (look.lettersOf(place)) {
      const letter = firstLetter(look, place, y);
      if (letter === null) continue;
      return () => (look.isThere(place) ? (look.letterBox(place, letter)?.top ?? null) : null);
    }
    const inside = findRead(look, look.partsOf(place), y);
    if (inside) return inside;
    if ([...look.partsOf(place)].length) continue;
    const part = Math.max(0, y - box.top) / box.height;
    return () => {
      const now = look.isThere(place) ? look.boxOf(place) : null;
      return now && now.top + part * now.height;
    };
  }
  return null;
}
