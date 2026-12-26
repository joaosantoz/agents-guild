// Finds what is at a height of the page. Its answer says where that is now, or null when it left the page.
export type FindRead = (y: number) => (() => number | null) | null;
type Placed = { getBoundingClientRect(): { readonly top: number }; readonly isConnected: boolean };
export type Scrolled = Pick<Placed, "getBoundingClientRect"> & { scrollTop: number; querySelectorAll(selector: string): Iterable<Placed> };

// The entries go down in order, so a scroll in a long list measures only a few of them.
function firstFrom<Entry extends Placed>(entries: readonly Entry[], top: number): Entry | undefined {
  let [first, after] = [0, entries.length];
  while (first < after) {
    const middle = Math.floor((first + after) / 2);
    if ((entries[middle]?.getBoundingClientRect().top ?? top) >= top) after = middle;
    else first = middle + 1;
  }
  return entries[first];
}

// Holds the first entry that begins in view, and says how far it went since then. An entry that left the list went nowhere.
export function hold(area: Scrolled): () => number {
  const topOf = (entry: Placed) => entry.getBoundingClientRect().top - area.getBoundingClientRect().top;
  const entries = [...area.querySelectorAll(".entry")];
  const held = firstFrom(entries, area.getBoundingClientRect().top) ?? entries.at(-1);
  if (!held) return () => 0;
  const before = topOf(held);
  return () => (held.isConnected ? topOf(held) - before : 0);
}

// Below the fade at the top, where a reader begins.
const readingLine = 80;

// For a change of width, which breaks the lines of an answer again. One that is larger than the view would go away
// from the reader if only the entries were held, so this holds the first letter of the line that is read.
export function holdLine(area: Scrolled, findRead: FindRead): () => number {
  const otherwise = hold(area);
  // At the top, nothing above it can push the text.
  if (!area.scrollTop) return otherwise;
  const topOf = () => area.getBoundingClientRect().top;
  const read = findRead(topOf() + readingLine);
  const before = read?.();
  if (!read || before === undefined || before === null) return otherwise;
  const at = before - topOf();
  return () => {
    const now = read();
    return now === null ? otherwise() : now - topOf() - at;
  };
}

// Keeps what is read in its place while the entries change their height: the end for who is at the end, and
// otherwise the entry in view. The browser doesn't do it, because the areas have no scroll anchor.
export async function holdPlace(area: Scrolled, isAtEnd: boolean, toEnd: () => void, redraw: () => Promise<void>, moved = hold(area)): Promise<void> {
  await redraw();
  if (isAtEnd) return toEnd();
  area.scrollTop += moved();
}
