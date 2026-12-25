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

type Tools = {
  readonly area: () => Area | null;
  readonly isAtEnd: () => boolean;
  readonly toEnd: () => void;
  readonly measure: () => void;
  readonly drawn: () => Promise<void>;
};

// The places of many messages can open at the same time. One by one, each would count the height of the others too.
export function createOpener({ area, isAtEnd, toEnd, measure, drawn }: Tools): (opening: Opening) => void {
  let waiting: Opening[] = [];
  let isOpening = false;

  async function openAll(): Promise<void> {
    isOpening = true;
    await Promise.resolve();
    while (waiting.length) {
      const openings = waiting;
      waiting = [];
      const shown = area();
      if (shown) await openPlaces(shown, openings, isAtEnd() ? toEnd : null, drawn);
      else openings.forEach(({ redraw }) => redraw());
    }
    isOpening = false;
    measure();
  }

  return (opening) => {
    waiting.push(opening);
    if (!isOpening) void openAll();
  };
}
