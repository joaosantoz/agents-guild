import { holdLine } from "./holding.ts";
import { type Box, findRead, type Look } from "./reading-line.ts";

// The hour changes its place with the width, and the others aren't what is read.
const besideText = ".hour, .hidden, .inRoom > .picture";

const boxIn = ({ top, height }: DOMRect): Box | null => (height ? { top, height } : null);

function inPage(): Look<Node> {
  const range = document.createRange();
  return {
    boxOf: (place) => {
      if (place instanceof Element) return place.matches(besideText) ? null : boxIn(place.getBoundingClientRect());
      if (!(place instanceof Text)) return null;
      range.selectNodeContents(place);
      return boxIn(range.getBoundingClientRect());
    },
    // A drawing has no text, and its lines aren't parts of a message.
    partsOf: (place) => (place instanceof SVGElement ? [] : place.childNodes),
    lettersOf: (place) => (place instanceof Text ? place.length : 0),
    letterBox: (place, letter) => {
      if (!(place instanceof Text) || letter >= place.length) return null;
      range.setStart(place, letter);
      range.setEnd(place, letter + 1);
      // A letter that begins a line can also have a box without width at the end of the line before.
      const box = [...range.getClientRects()].find(({ width }) => width > 0);
      return box ? boxIn(box) : null;
    },
    isThere: (place) => place.isConnected,
  };
}

// The entries go down in order, so only the one that has the line, and what comes after it, are looked at.
function entriesFrom(area: Element, y: number): readonly Element[] {
  const entries = [...area.querySelectorAll(".entry, .waitingOne")];
  let [first, after] = [0, entries.length];
  while (first < after) {
    const middle = Math.floor((first + after) / 2);
    if ((entries[middle]?.getBoundingClientRect().bottom ?? y) > y) after = middle;
    else first = middle + 1;
  }
  return entries.slice(first);
}

export const holdReading = (area: HTMLElement): (() => number) => holdLine(area, (y) => findRead(inPage(), entriesFrom(area, y), y));
