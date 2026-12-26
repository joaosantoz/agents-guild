import { holdLine } from "./holding.ts";
import { type Box, findRead, type Look } from "./reading-line.ts";

// Where the text and the images of a message are. The hour, the names and the states around it aren't what is read, and
// the hour changes its place with the width.
const messages = ".said, .between";
const texts = ".bubble, .sentImages, .betweenShort, .between > .formatted";
const besideText = ".quoted, .hidden";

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
    partsOf: (place) => {
      if (place instanceof SVGElement) return [];
      return place instanceof Element && place.matches(messages) ? place.querySelectorAll(texts) : place.childNodes;
    },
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
