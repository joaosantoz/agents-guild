type Area = { scrollTop: number; readonly scrollHeight: number; readonly clientHeight: number };

const nearTheEnd = 40;

export function createEnd(area: () => Area | null, box: (value: boolean) => { value: boolean }) {
  const hasNewBelow = box(false);
  let isAtEnd = true;

  const toEnd = (): void => {
    const element = area();
    if (element) element.scrollTop = element.scrollHeight;
    isAtEnd = true;
    hasNewBelow.value = false;
  };

  return {
    hasNewBelow,
    isAtEnd: (): boolean => isAtEnd,
    toEnd,
    measure: (): void => {
      const element = area();
      if (!element?.clientHeight) return;
      isAtEnd = element.scrollHeight - element.scrollTop - element.clientHeight < nearTheEnd;
      if (isAtEnd) hasNewBelow.value = false;
    },
    resized: (): void => {
      if (isAtEnd) toEnd();
    },
  };
}
