type Area = { scrollTop: number; readonly scrollHeight: number; readonly clientHeight: number; readonly clientWidth: number };

const nearTheEnd = 40;

const nowhere = () => 0;

export function createEnd<Shown extends Area, Box extends { value: boolean }>(area: () => Shown | null, box: (value: boolean) => Box, hold: (area: Shown) => () => number) {
  const hasNewBelow = box(false);
  // The end is more than one screen away.
  const isFar = box(false);
  let isAtEnd = true;
  let top = 0;
  let moved = nowhere;
  let wasHidden = false;
  let width: number | null = null;
  // The height that the area had when its end was last in view.
  let height = 0;
  // Where the page itself scrolled the list, until the browser says it.
  let ownTop: number | null = null;

  const see = (element: Shown): void => {
    isFar.value = element.scrollHeight - element.scrollTop - 2 * element.clientHeight > 0;
  };

  const toEnd = (): void => {
    const element = area();
    if (element) {
      element.scrollTop = element.scrollHeight;
      height = element.clientHeight;
    }
    isAtEnd = true;
    isFar.value = false;
    hasNewBelow.value = false;
  };

  // Also for a list that is hidden now, which loses its place, so that it comes back at the top.
  const toTop = (): void => {
    const element = area();
    if (element) element.scrollTop = 0;
    isAtEnd = false;
    top = 0;
    moved = nowhere;
    if (element?.clientHeight) see(element);
  };

  const measure = (): void => {
    const element = area();
    if (!element?.clientHeight || wasHidden) return;
    // The browser tells a scroll before a new size, and what was read has to come back to its place first.
    if (width !== null && element.clientWidth !== width) return;
    top = element.scrollTop;
    width = element.clientWidth;
    const below = element.scrollHeight - element.scrollTop - element.clientHeight;
    // A field that grows below the area takes its last lines away, and nobody scrolled. A field that gets empty and full
    // again in one frame has the same size for the browser, which tells nothing, so the area goes to its end here.
    const lost = Math.max(0, height - element.clientHeight);
    if (isAtEnd && below >= nearTheEnd && below - lost < nearTheEnd) return toEnd();
    isAtEnd = below < nearTheEnd;
    height = element.clientHeight;
    if (isAtEnd) hasNewBelow.value = false;
    see(element);
    const isOwn = ownTop === element.scrollTop;
    ownTop = null;
    if (isAtEnd) moved = nowhere;
    else if (!isOwn) moved = hold(element);
  };

  return {
    hasNewBelow,
    isFar,
    isAtEnd: (): boolean => isAtEnd,
    toEnd,
    toTop,
    measure,
    // The page took the list to a message that was asked for. This place wins over the one from before the list was hidden.
    placed: (): void => {
      if (area()?.clientHeight) wasHidden = false;
      measure();
    },
    // An area that leaves the page loses its place, and it comes back at the top. Its entries can change their
    // height while nobody can measure them, so the place is the one of the entry that was in view.
    resized: (): void => {
      const element = area();
      const isBack = wasHidden && Boolean(element?.clientHeight);
      wasHidden = !element?.clientHeight;
      const before = width;
      if (element?.clientHeight) width = element.clientWidth;
      if (isAtEnd) return toEnd();
      if (!element?.clientHeight) return;
      if (isBack) element.scrollTop = top;
      // Another width breaks the lines in other places, so what is above what is read has another height. With the
      // same width, who opened a text in view sees it grow down.
      if (!isBack && width === before) {
        moved = hold(element);
        see(element);
        return;
      }
      // The same line is held in the whole drag. Another one in each frame would add up small differences.
      const from = element.scrollTop;
      element.scrollTop += moved();
      top = element.scrollTop;
      if (top !== from) ownTop = top;
      see(element);
    },
  };
}
