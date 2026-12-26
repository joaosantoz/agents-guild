type Area = { scrollTop: number; readonly scrollHeight: number; readonly clientHeight: number; readonly clientWidth: number };

const nearTheEnd = 40;

const nowhere = () => 0;

export function createEnd<Shown extends Area>(area: () => Shown | null, box: (value: boolean) => { value: boolean }, hold: (area: Shown) => () => number) {
  const hasNewBelow = box(false);
  let isAtEnd = true;
  let top = 0;
  let moved = nowhere;
  let wasHidden = false;
  let width = 0;

  const toEnd = (): void => {
    const element = area();
    if (element) element.scrollTop = element.scrollHeight;
    isAtEnd = true;
    hasNewBelow.value = false;
  };

  // Also for a list that is hidden now, which loses its place, so that it comes back at the top.
  const toTop = (): void => {
    const element = area();
    if (element) element.scrollTop = 0;
    isAtEnd = false;
    top = 0;
    moved = nowhere;
  };

  const measure = (): void => {
    const element = area();
    if (!element?.clientHeight || wasHidden) return;
    top = element.scrollTop;
    width = element.clientWidth;
    isAtEnd = element.scrollHeight - element.scrollTop - element.clientHeight < nearTheEnd;
    if (isAtEnd) hasNewBelow.value = false;
    moved = isAtEnd ? nowhere : hold(element);
  };

  return {
    hasNewBelow,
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
      if (isAtEnd) return toEnd();
      if (!element?.clientHeight) return;
      if (isBack) element.scrollTop = top;
      // Another width breaks the lines in other places, so what is above what is read has another height. With the
      // same width, who opened a text in view sees it grow down.
      if (isBack || element.clientWidth !== width) element.scrollTop += moved();
      width = element.clientWidth;
      moved = hold(element);
    },
  };
}
