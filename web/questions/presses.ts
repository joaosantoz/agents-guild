export const answersAfter = 500;
const mostMovedInClick = 4;

type Press = { readonly shownAt: number; readonly partAt: number; readonly now: number; readonly firstClickAt: number; readonly clicks: number; readonly moved: number; readonly hasSelection: boolean };

// Letting go of the mouse at the end of a selection is a click too. A selection from before stays, and holds no press.
// A box that has just appeared under the pointer takes no press, and neither does the second click of a double one that began in the part before.
export function counts({ shownAt, partAt, now, firstClickAt, clicks, moved, hasSelection }: Press): boolean {
  if (now - shownAt < answersAfter) return false;
  if (clicks > 1 && firstClickAt <= partAt) return false;
  return !(clicks > 0 && moved > mostMovedInClick && hasSelection);
}
