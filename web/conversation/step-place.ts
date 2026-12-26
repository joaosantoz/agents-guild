import { nextTick } from "vue";

// What opens above the view would push what is read, and what opens in it leaves the line that was clicked in its place.
export async function redrawIn(root: HTMLElement | null, change: () => void): Promise<void> {
  const area = root?.closest<HTMLElement>(".entries");
  const isAbove = area && root && root.getBoundingClientRect().bottom < area.getBoundingClientRect().top;
  const before = isAbove ? area.scrollHeight : 0;
  change();
  await nextTick();
  if (isAbove) area.scrollTop += area.scrollHeight - before;
  // The conversation measures itself again, so a later change doesn't take it to the end.
  root?.dispatchEvent(new Event("toggle"));
}
