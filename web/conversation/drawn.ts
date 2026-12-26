import type { Row } from "./signs.ts";

// How many rows the page draws at the opening, and how many more each time that they don't reach one screen above the view.
export const rowsAtATime = 24;

function idsOf({ entry }: Row): readonly string[] {
  if (entry.kind === "sign") return entry.messages.map(({ id }) => id);
  return entry.kind === "steps" ? entry.titles.map(({ id }) => id) : [entry.id];
}

export const topOf = (rows: readonly Row[]): string | null => (rows[0] && idsOf(rows[0])[0]) ?? null;

// The rows to draw, up to the last one. A row that was drawn before never leaves. `reached` is an entry that has to be
// drawn, with some rows above it, and so is the first new one.
export function drawnOf(rows: readonly Row[], before: readonly Row[], reached: string | null): readonly Row[] {
  const known = new Set(before.flatMap(idsOf));
  const kept = rows.findIndex((row) => idsOf(row).some((id) => known.has(id)));
  const needed = [rows.length, rows.findIndex(({ isFirstNew }) => isFirstNew), reached === null ? -1 : rows.findIndex((row) => idsOf(row).includes(reached))];
  const starts = needed.filter((index) => index >= 0).map((index) => Math.max(0, index - rowsAtATime));
  return rows.slice(Math.min(...starts, kept === -1 ? rows.length : kept));
}
