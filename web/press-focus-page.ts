import { takesFocus } from "./press-focus.ts";

const pressable = "button, a[href], summary, input[type=checkbox], input[type=radio]";

// Safari doesn't give the focus to a button or a link that is clicked, and what closes later gives it back to who had it.
// Where the browser already gives it, this changes nothing.
export function givePressFocus(page: Document): void {
  let wasPrevented = false;
  page.defaultView?.addEventListener("mousedown", (event) => (wasPrevented = event.defaultPrevented));
  page.addEventListener(
    "click",
    ({ target, detail }) => {
      const button = target instanceof HTMLElement || target instanceof SVGElement ? target.closest<HTMLElement>(pressable) : null;
      if (button && takesFocus<Node>(button, page.activeElement, page.body, { wasPrevented, clicks: detail })) button.focus({ preventScroll: true, focusVisible: false });
    },
    { capture: true },
  );
}
