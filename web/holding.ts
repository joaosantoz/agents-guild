type Placed = { getBoundingClientRect(): { readonly top: number }; readonly isConnected: boolean };
export type Scrolled = Pick<Placed, "getBoundingClientRect"> & { scrollTop: number; querySelectorAll(selector: string): Iterable<Placed> };

// The entries go down in order, so a scroll in a long list measures only a few of them.
function firstFrom(entries: readonly Placed[], top: number): Placed | undefined {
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

// Keeps what is read in its place while the entries change their height: the end for who is at the end, and
// otherwise the entry in view. The browser doesn't do it, because the areas have no scroll anchor.
export async function holdPlace(area: Scrolled, isAtEnd: boolean, toEnd: () => void, redraw: () => Promise<void>): Promise<void> {
  const moved = hold(area);
  await redraw();
  if (isAtEnd) return toEnd();
  area.scrollTop += moved();
}
