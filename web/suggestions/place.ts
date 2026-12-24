export type Place = { readonly isAbove: boolean; readonly height: number };

const highest = 276;
const margin = 8;

// A list that opened above stays there while it is open, also when it becomes short enough to fit below.
export function placeOf(field: { readonly top: number; readonly bottom: number }, windowHeight: number, listHeight: number, wasAbove: boolean): Place {
  const above = field.top - margin;
  const below = windowHeight - field.bottom - margin;
  const isAbove = above > below && (wasAbove || Math.min(listHeight, highest) > below);
  return { isAbove, height: Math.max(0, Math.min(highest, isAbove ? above : below)) };
}

export function scrolledTo(line: { readonly top: number; readonly height: number }, list: { readonly top: number; readonly height: number }): number {
  if (line.top < list.top) return line.top;
  return Math.max(list.top, line.top + line.height - list.height);
}
