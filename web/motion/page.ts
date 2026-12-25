import { watch } from "vue";
import { hasLessMovement, isPageFrozen } from "../bots/stage.ts";
import { createMover } from "./mover.ts";
import type { Way } from "./opening.ts";

export const mover = createMover((work) => void requestAnimationFrame(work));

// A page that must be still ends what moves at once. The browser gives no frames to a hidden page.
watch([isPageFrozen, hasLessMovement], () => mover.finishAll(), { flush: "sync" });

// True while the page answers a press of the mouse or of a finger. A click made by a key has no count, and Vue draws before the timer.
let isPressing = false;
function press({ detail }: MouseEvent): void {
  isPressing = detail > 0;
  setTimeout(() => (isPressing = false));
}
window.addEventListener("mousedown", press, { capture: true });
window.addEventListener("click", press, { capture: true });

export const isByHand = (): boolean => isPressing;

// A message is moved when the user sent it with the hand, and appears a moment later.
let isSentByHand = false;
export const noteSending = (): void => void (isSentByHand = isByHand());
export function takeSending(): boolean {
  const wasByHand = isSentByHand;
  isSentByHand = false;
  return wasByHand;
}

export function wayOf(isHand: boolean): Way {
  if (!isHand || isPageFrozen.value) return "still";
  return hasLessMovement.value ? "fades" : "moves";
}
