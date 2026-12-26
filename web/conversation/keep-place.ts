import { nextTick } from "vue";

// A conversation shorter than the window stands at its bottom and grows up, so what was pressed is taken back to its place.
export async function keepPlace(element: HTMLElement | null, change: () => void): Promise<void> {
  const topOf = () => element?.getBoundingClientRect().top ?? 0;
  const before = topOf();
  change();
  await nextTick();
  const area = element?.closest(".entries");
  if (area) area.scrollTop += topOf() - before;
  // The conversation measures itself again, so a later change doesn't take it to the end.
  element?.dispatchEvent(new Event("toggle"));
}
