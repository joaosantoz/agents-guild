type Change = (isWide: boolean) => void;
const changes = new WeakMap<Element, Change>();

// One observer for every code and table of the page, because a long conversation has hundreds of them.
const observer = new ResizeObserver((entries) => {
  const boxes = new Set(entries.map(({ target }) => (changes.has(target) ? target : target.parentElement)));
  const measured = [...boxes].flatMap((box) => (box ? [{ change: changes.get(box), isWide: box.scrollWidth > box.clientWidth }] : []));
  for (const { change, isWide } of measured) change?.(isWide);
});

export function watchWidth(box: Element, change: Change): () => void {
  const watched = [box, ...box.children];
  changes.set(box, change);
  for (const element of watched) observer.observe(element);
  return () => {
    changes.delete(box);
    for (const element of watched) observer.unobserve(element);
  };
}
