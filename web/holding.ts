type Placed = { getBoundingClientRect(): { readonly top: number }; readonly isConnected: boolean };
type Box = { readonly top: number; readonly height: number };
type Block = { getBoundingClientRect(): Box; readonly isConnected: boolean };
type LinedEntry = Block & { querySelectorAll(selector: string): Iterable<Block> };
export type Lined = { getBoundingClientRect(): { readonly top: number }; scrollTop: number; readonly clientHeight: number; querySelectorAll(selector: string): Iterable<LinedEntry> };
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

// The names that only screen readers read aren't in the text.
const blocks = ":is(p, li, pre, tr, h1, h2, h3, h4, h5, h6):not(.hidden)";

// For a change of width, which breaks the lines of an answer again. One that is larger than the view would go away
// from the reader if only the entries were held, so this holds a paragraph inside it.
export function holdLine(area: Lined): () => number {
  const view = area.getBoundingClientRect();
  const isInView = ({ top }: Box) => top >= view.top && top < view.top + area.clientHeight;
  const entries = [...area.querySelectorAll(".entry")];
  const next = firstFrom(entries, view.top);
  const cut = next ? entries[entries.indexOf(next) - 1] : entries.at(-1);
  // A block of a closed part has no height.
  const inside = [...(cut?.querySelectorAll(blocks) ?? [])].map((block) => ({ block, box: block.getBoundingClientRect() })).filter(({ box }) => box.height > 0);
  const begins = inside.find(({ box }) => isInView(box))?.block ?? (next && isInView(next.getBoundingClientRect()) ? next : null);
  const held = begins ?? inside.findLast(({ box }) => box.top < view.top && box.top + box.height > view.top)?.block ?? cut;
  if (!held) return () => 0;
  const before = held.getBoundingClientRect();
  // Nothing begins in view, so what is held is the same part of the only text that is there.
  const part = begins ? 0 : (view.top - before.top) / before.height;
  const at = before.top + part * before.height - view.top;
  const otherwise = hold(area);
  return () => {
    if (!held.isConnected) return otherwise();
    const { top, height } = held.getBoundingClientRect();
    return top + part * height - area.getBoundingClientRect().top - at;
  };
}

// Keeps what is read in its place while the entries change their height: the end for who is at the end, and
// otherwise the entry in view. The browser doesn't do it, because the areas have no scroll anchor.
export async function holdPlace(area: Scrolled, isAtEnd: boolean, toEnd: () => void, redraw: () => Promise<void>, moved = hold(area)): Promise<void> {
  await redraw();
  if (isAtEnd) return toEnd();
  area.scrollTop += moved();
}
