type Area = { scrollTop: number; readonly scrollHeight: number; readonly clientHeight: number };

const nearTheEnd = 40;

export function createEnd(area: () => Area | null, box: (value: boolean) => { value: boolean }) {
  const hasNewBelow = box(false);
  let isAtEnd = true;
  let top = 0;
  let wasHidden = false;

  const toEnd = (): void => {
    const element = area();
    if (element) element.scrollTop = element.scrollHeight;
    isAtEnd = true;
    hasNewBelow.value = false;
  };

  const measure = (): void => {
    const element = area();
    if (!element?.clientHeight || wasHidden) return;
    top = element.scrollTop;
    isAtEnd = element.scrollHeight - element.scrollTop - element.clientHeight < nearTheEnd;
    if (isAtEnd) hasNewBelow.value = false;
  };

  return {
    hasNewBelow,
    isAtEnd: (): boolean => isAtEnd,
    toEnd,
    measure,
    // The page took the list to a message that was asked for. This place wins over the one from before the list was hidden.
    placed: (): void => {
      if (area()?.clientHeight) wasHidden = false;
      measure();
    },
    // An area that leaves the page loses its place, and it comes back at the top.
    resized: (): void => {
      const element = area();
      const isBack = wasHidden && Boolean(element?.clientHeight);
      wasHidden = !element?.clientHeight;
      if (isAtEnd) toEnd();
      else if (isBack && element) element.scrollTop = top;
    },
  };
}
