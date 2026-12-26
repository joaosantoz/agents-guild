import { hasBegun, type Point } from "../board/drag.ts";

const edgeWait = 150;
const edgeSpeed = 600;
const longestFrame = 50;

type Side = { readonly across: number; readonly along: number };
type Press = {
  readonly isDragging: () => boolean;
  readonly begin: (from: Point, event: PointerEvent) => void;
  readonly follow: (event: PointerEvent) => void;
  // "at" is only there for a real drop. Everything else takes back what the hand has.
  readonly end: (isDrop: boolean, at?: number) => void;
  readonly scrolls: () => void;
};

export function scrollerOf(element: Element): Element {
  for (let one = element.parentElement; one; one = one.parentElement) {
    if (one.scrollHeight > one.clientHeight && /auto|scroll/.test(getComputedStyle(one).overflowY)) return one;
  }
  return document.scrollingElement ?? document.documentElement;
}

function stopEvent(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
}

// The press that ends a drag is never a click, also when Esc ended the drag before.
export function swallowClick(): void {
  const own = new AbortController();
  const capture = { capture: true, signal: own.signal };
  window.addEventListener("click", stopEvent, capture);
  for (const name of ["pointerup", "pointercancel"]) window.addEventListener(name, () => setTimeout(() => own.abort()), capture);
  window.addEventListener("pointerdown", () => own.abort(), capture);
}

// A finger scrolls, and never drags.
export const canDrag = ({ pointerType, isPrimary, button, ctrlKey }: PointerEvent): boolean => pointerType !== "touch" && isPrimary && button === 0 && !ctrlKey;

// Follows one press until its end. Aborting it stops listening.
export function followPress(event: PointerEvent, { isDragging, begin, follow, end, scrolls }: Press): AbortController {
  const own = new AbortController();
  const from = { x: event.clientX, y: event.clientY };
  const capture = { capture: true, signal: own.signal };
  const isOwn = (other: PointerEvent) => other.pointerId === event.pointerId;
  const cancel = (): void => end(false);
  window.addEventListener("pointermove", (next) => {
    if (!isOwn(next)) return;
    // The button was let go where the page couldn't see it.
    if (!(next.buttons & 1)) return cancel();
    if (isDragging()) return follow(next);
    if (hasBegun(from, { x: next.clientX, y: next.clientY })) begin(from, next);
  }, capture);
  window.addEventListener("pointerup", (next) => {
    if (!isOwn(next)) return;
    if (isDragging()) follow(next);
    end(true, next.timeStamp);
  }, capture);
  window.addEventListener("pointercancel", (next) => isOwn(next) && cancel(), capture);
  window.addEventListener("lostpointercapture", (next) => isOwn(next) && isDragging() && cancel(), capture);
  window.addEventListener("blur", cancel, { signal: own.signal });
  window.addEventListener("keydown", (key) => {
    if (!isDragging()) return;
    stopEvent(key);
    if (key.key === "Escape") cancel();
  }, capture);
  window.addEventListener("scroll", scrolls, { ...capture, passive: true });
  return own;
}

// One loop, and only while the hand is near an edge that still scrolls.
export function createEdgeScroll(isDragging: () => boolean, scroll: (far: Side) => void) {
  let side: Side = { across: 0, along: 0 };
  let since = 0;
  let last = 0;
  let isAsked = false;

  function step(time: number): void {
    isAsked = false;
    if (!isDragging() || (!side.across && !side.along)) return;
    const far = (Math.min(longestFrame, time - last) / 1000) * edgeSpeed;
    last = time;
    if (time - since >= edgeWait) scroll({ across: side.across * far, along: side.along * far });
    ask();
  }

  function ask(): void {
    if (isAsked) return;
    isAsked = true;
    requestAnimationFrame(step);
  }

  return {
    look: (next: Side): void => {
      if (next.across !== side.across || next.along !== side.along) since = last = performance.now();
      side = next;
      if (next.across || next.along) ask();
    },
    leave: (): void => void (side = { across: 0, along: 0 }),
  };
}
