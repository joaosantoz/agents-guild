const opensAfterMilliseconds = 300;
const leavesAfterMilliseconds = 150;
const gap = 8;
const fromWindow = 12;
// The text of the box begins where the key begins.
const padding = 14;

type Rectangle = { readonly left: number; readonly top: number; readonly bottom: number };
type Size = { readonly width: number; readonly height: number };

export function boxPlace(key: Rectangle, box: Size, page: Size): { readonly left: number; readonly top: number } {
  const above = key.top - gap - box.height;
  return {
    left: Math.max(fromWindow, Math.min(key.left - padding, page.width - fromWindow - box.width)),
    top: above >= fromWindow ? above : key.bottom + gap,
  };
}

// The page shows the box of one key at a time.
export function createShownKey<Key>(shown: { value: Key | null }) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiting: Key | null = null;

  function show(key: Key | null): void {
    clearTimeout(timer);
    waiting = null;
    shown.value = key;
  }

  return {
    show,
    hide: () => show(null),
    // A pointer that only passes opens nothing. With a box already open, the next one opens at once.
    point(key: Key): void {
      if (shown.value !== null) return show(key);
      clearTimeout(timer);
      waiting = key;
      timer = setTimeout(() => show(key), opensAfterMilliseconds);
    },
    leave(): void {
      if (shown.value === null) return show(null);
      clearTimeout(timer);
      timer = setTimeout(() => show(null), leavesAfterMilliseconds);
    },
    stay: () => clearTimeout(timer),
    // The key left the page or lost the focus.
    drop(key: Key): void {
      if (shown.value === key || waiting === key) show(null);
    },
  };
}
