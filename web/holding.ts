type Placed = { getBoundingClientRect(): { readonly top: number } };
export type Scrolled = Placed & { scrollTop: number; querySelectorAll(selector: string): Iterable<Placed> };

// Keeps what is read in its place while the entries change their height: the end for who is at the end, and
// otherwise the first entry that begins in view. The browser doesn't do it, because the areas have no scroll anchor.
export async function holdPlace(area: Scrolled, isAtEnd: boolean, toEnd: () => void, redraw: () => Promise<void>): Promise<void> {
  const top = () => area.getBoundingClientRect().top;
  const entries = [...area.querySelectorAll(".entry")];
  const held = entries.find((entry) => entry.getBoundingClientRect().top >= top()) ?? entries.at(-1);
  const before = held && held.getBoundingClientRect().top - top();
  await redraw();
  if (isAtEnd) return toEnd();
  if (held && before !== undefined) area.scrollTop += held.getBoundingClientRect().top - top() - before;
}
