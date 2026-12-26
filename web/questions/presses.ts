export const answersAfter = 500;

type Press = { readonly shownAt: number; readonly partAt: number; readonly now: number; readonly clicks: number; readonly hasSelection: boolean };

// A box that has just appeared under the pointer takes no press, and neither does the second click of a double one in the next part.
export function counts({ shownAt, partAt, now, clicks, hasSelection }: Press): boolean {
  if (now - shownAt < answersAfter) return false;
  if (clicks > 1 && now - partAt < answersAfter) return false;
  return !(clicks > 0 && hasSelection);
}
