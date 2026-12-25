type Placed = { getBoundingClientRect(): { readonly top: number } };
type Area = Placed & { scrollTop: number; readonly scrollHeight: number };
export type Opening = { readonly place: Placed; readonly redraw: () => void };

// What grows above the top of the view pushes everything that is in view, and what grows below it pushes nothing that was read.
export async function openPlaces(area: Area, openings: readonly Opening[], toEnd: (() => void) | null, drawn: () => Promise<void>): Promise<void> {
  const { top } = area.getBoundingClientRect();
  const { above = [], below = [] } = Object.groupBy(openings, ({ place }) => (place.getBoundingClientRect().top < top ? "above" : "below"));
  const { scrollHeight } = area;
  above.forEach(({ redraw }) => redraw());
  await drawn();
  if (!toEnd) area.scrollTop += area.scrollHeight - scrollHeight;
  below.forEach(({ redraw }) => redraw());
  await drawn();
  toEnd?.();
}
