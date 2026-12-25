import { computed, nextTick, onDeactivated, onUnmounted, type ShallowRef, shallowRef, watch } from "vue";
import type { BoardListAnswer, CardLineView, CardPlace } from "../../contract/board.ts";
import { inPlace, type Piece } from "../motion/mover.ts";
import { mover, wayOf } from "../motion/page.ts";
import { type Box, type ColumnBox, edgeOf, hasBegun, type Held, isIn, isSameSpot, leanOf, placeIn, type Point, roomFor, type Sample, speedOf, type Spot, spotOf, topOf } from "./drag.ts";
import { dropped, type Move } from "./moves.ts";

type Options = {
  // The element around the columns. It has the outline, and it scrolls sideways.
  readonly area: Readonly<ShallowRef<HTMLElement | null>>;
  readonly outline: Readonly<ShallowRef<HTMLElement | null>>;
  readonly list: () => BoardListAnswer;
  // The cards that the filter shows.
  readonly shown: () => readonly CardLineView[];
  readonly canBegin: () => boolean;
  // It draws the card in its new place at once, and ends after the server answered and the board was read again.
  readonly send: (number: number, target: Move, version: number) => Promise<void>;
};

type Drag = {
  readonly held: Held;
  readonly version: number;
  // From the corner of the card to the hand.
  readonly grip: Point;
  readonly width: number;
  readonly scroller: Element;
  readonly pointer: number;
  hand: Point;
  samples: readonly Sample[];
  columns: readonly ColumnBox[];
  // Where the columns are seen, and where the page that scrolls is.
  area: Box;
  page: Box;
  spot: Spot | null;
};

type Seen = { readonly left: number; readonly top: number };

const ofLift = { seconds: 0.22 };
const ofRoom = 0.3;
const ofLean = { seconds: 0.3 };
const ofRest = { seconds: 0.4 };
const ofRelease = { seconds: 0.34 };
const landing = { seconds: 0.38, damping: 0.8, paces: { size: ofRelease, lean: ofRelease } };
const goingBack = { seconds: ofRoom, paces: { size: ofRelease, lean: ofRelease } };
const still = { right: 0, down: 0 };
const lifted = 1.025;
const restsAfter = 70;
const edgeWait = 150;
const edgeSpeed = 600;
const longestFrame = 50;

function scrollerOf(element: Element): Element {
  for (let one = element.parentElement; one; one = one.parentElement) {
    if (one.scrollHeight > one.clientHeight && /auto|scroll/.test(getComputedStyle(one).overflowY)) return one;
  }
  return document.scrollingElement ?? document.documentElement;
}

const moves = () => wayOf(true) === "moves";
const isNear = (top: number, height: number) => top + height > -innerHeight / 2 && top < innerHeight * 1.5;

function stopEvent(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
}

// The press that ends a drag is never a click, also when Esc ended the drag before.
function swallowClick(): void {
  const own = new AbortController();
  const capture = { capture: true, signal: own.signal };
  window.addEventListener("click", stopEvent, capture);
  for (const name of ["pointerup", "pointercancel"]) window.addEventListener(name, () => setTimeout(() => own.abort()), capture);
  window.addEventListener("pointerdown", () => own.abort(), capture);
}

const buttonIn = (line: Element) => line.querySelector<HTMLElement>("button.card");
const numberOf = (line: Element) => Number(buttonIn(line)?.dataset["card"]);

export function useCardDrag({ area, outline, list, shown, canBegin, send }: Options) {
  // The board doesn't change under the hand. What arrives is drawn when the hand lets go.
  const frozen = shallowRef<BoardListAnswer | null>(null);
  const board = computed(() => frozen.value ?? list());
  const hand = mover.piece();
  const frame = mover.piece();
  const moved = new Map<number, { readonly piece: Piece; readonly line: HTMLElement; to: number }>();
  let drag: Drag | null = null;
  // The card that isn't in its line yet: in the hand, or on its way.
  let flying: { readonly number: number; readonly button: HTMLElement; readonly left: number; readonly top: number } | null = null;
  let landingOf: number | null = null;
  let waiting: AbortController | null = null;
  let rest: ReturnType<typeof setTimeout> | undefined;

  const lineOf = (number: number) => area.value?.querySelector<HTMLElement>(`[data-card="${number}"]`)?.closest("li") ?? null;
  const seenOf = (): Seen | null => (flying ? { left: flying.left + hand.right(), top: flying.top + hand.down() } : null);

  // The card leaves the columns, which would cut it at their edge, and its line keeps the space.
  function lift(number: number, line: HTMLElement, { left, top }: Seen, width: number, height: number): void {
    const button = buttonIn(line);
    if (!button) return;
    if (flying?.button !== button) putDown();
    line.style.height = `${height}px`;
    button.popover = "manual";
    Object.assign(button.style, { left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px` });
    if (!button.matches(":popover-open")) button.showPopover();
    flying = { number, button, left, top };
    hand.showIn(button);
  }

  function putDown(): void {
    if (!flying) return;
    const { button } = flying;
    flying = null;
    hand.stop(inPlace);
    button.classList.remove("held");
    if (button.matches(":popover-open")) button.hidePopover();
    button.removeAttribute("popover");
    for (const name of ["left", "top", "width", "height"]) button.style.removeProperty(name);
    button.closest("li")?.style.removeProperty("height");
  }

  // The places without the movement. It reads them all together, so the page is worked out once.
  function measure(): ColumnBox[] {
    const sections = [...(area.value?.querySelectorAll<HTMLElement>(".column") ?? [])];
    return sections.flatMap((section) => {
      const place = placeIn(section.dataset["place"]);
      const inside = section.querySelector("ul")?.getBoundingClientRect();
      if (!place || !inside) return [];
      const cards = [...section.querySelectorAll("li")].flatMap((line) => {
        const { top, height } = line.getBoundingClientRect();
        const number = numberOf(line);
        return height ? [{ number, top: top - (moved.get(number)?.piece.down() ?? 0), height }] : [];
      });
      return [{ place, left: inside.left, right: inside.right, top: section.querySelector(":scope > .empty")?.getBoundingClientRect().top ?? inside.top, cards }];
    });
  }

  const areaBox = (): Box => area.value?.getBoundingClientRect() ?? { left: 0, top: 0, right: 0, bottom: 0 };

  function shift(number: number, to: number, isAtOnce: boolean): void {
    const known = moved.get(number);
    if (known?.to === to && !isAtOnce) return;
    const line = known?.line ?? lineOf(number);
    if (!line) return;
    const own = known ?? { piece: mover.piece(), line, to };
    own.to = to;
    if (!known) {
      moved.set(number, own);
      own.piece.showIn(line);
    }
    const ended = (): void => {
      if (own.to === 0) moved.delete(number);
    };
    if (moves() && !isAtOnce) return own.piece.move({ to: { ...inPlace, down: to }, seconds: ofRoom, ended });
    own.piece.stop({ ...inPlace, down: to });
    ended();
  }

  // Only the cards that are near the screen move.
  function makeRoom({ columns, held, spot }: Drag): void {
    const room = roomFor(columns, held, spot);
    const boxes = new Map(columns.flatMap(({ cards }) => cards.map((card) => [card.number, card] as const)));
    for (const number of new Set([...moved.keys(), ...room.keys()])) {
      const box = boxes.get(number);
      const near = box !== undefined && isNear(box.top, box.height);
      if (near) shift(number, room.get(number) ?? 0, false);
      else if (moved.has(number)) shift(number, 0, true);
    }
  }

  function markTarget(place: CardPlace | null, height: number): void {
    for (const section of area.value?.querySelectorAll<HTMLElement>(".column") ?? []) {
      const isTarget = section.dataset["place"] === place;
      section.classList.toggle("target", isTarget);
      section.querySelector("ul")?.style.setProperty("padding-bottom", isTarget ? `${height}px` : "");
    }
  }

  function showOutline({ columns, held, spot, width }: Drag, wasIn: CardPlace | null): void {
    const element = outline.value;
    const around = area.value;
    if (!element || !around) return;
    element.hidden = !spot;
    const column = columns.find(({ place }) => place === spot?.place);
    if (!spot || !column) return;
    frame.showIn(element);
    const { left, top } = around.getBoundingClientRect();
    const to = { ...inPlace, right: column.left - left + around.scrollLeft, down: topOf(columns, held, spot) - top + around.scrollTop };
    Object.assign(element.style, { width: `${width}px`, height: `${held.height}px` });
    if (wasIn === spot.place && moves()) return frame.move({ to, seconds: ofRoom, ended: () => {} });
    frame.stop(to);
    if (moves()) element.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
  }

  function look(now: Drag): void {
    const [left, top] = [now.hand.x - now.grip.x, now.hand.y - now.grip.y];
    const spot = isIn(now.hand, { left: 0, top: 0, right: innerWidth, bottom: innerHeight }) ? spotOf(now.columns, now.area, now.held, { x: left + now.width / 2, y: top + now.held.height / 2 }) : null;
    if (isSameSpot(spot, now.spot)) return;
    const wasIn = now.spot?.place ?? null;
    now.spot = spot;
    const isElsewhere = wasIn !== (spot?.place ?? null);
    if (isElsewhere) markTarget(spot && spot.place !== now.held.from ? spot.place : null, now.held.height + 8);
    // The column that receives the card grows, and the area with it.
    if (isElsewhere) now.area = areaBox();
    makeRoom(now);
    showOutline(now, wasIn);
  }

  const heldAt = ({ hand: at, grip }: Drag) => ({ right: at.x - grip.x - (flying?.left ?? 0), down: at.y - grip.y - (flying?.top ?? 0) });

  function lean(now: Drag, degrees: number, pace: { readonly seconds: number }): void {
    if (!moves()) return;
    hand.move({ to: { ...inPlace, ...heldAt(now), size: lifted, lean: degrees }, seconds: ofRoom, paces: { size: ofLift, lean: pace }, ended: () => {} });
  }

  function follow(now: Drag, event: PointerEvent): void {
    now.hand = { x: event.clientX, y: event.clientY };
    now.samples = [...now.samples.slice(-20), { ...now.hand, at: event.timeStamp }];
    hand.hold(heldAt(now));
    lean(now, leanOf(speedOf(now.samples, event.timeStamp).right), ofLean);
    clearTimeout(rest);
    rest = setTimeout(() => drag === now && lean(now, 0, ofRest), restsAfter);
    look(now);
    edges.look(now);
  }

  // One loop, and only while the hand is near an edge that still scrolls.
  const edges = (() => {
    let side = { across: 0, along: 0 };
    let since = 0;
    let last = 0;
    let isAsked = false;

    function step(time: number): void {
      isAsked = false;
      if (!drag || !area.value || (!side.across && !side.along)) return;
      const far = (Math.min(longestFrame, time - last) / 1000) * edgeSpeed;
      last = time;
      if (time - since >= edgeWait) {
        area.value.scrollLeft += side.across * far;
        drag.scroller.scrollTop += side.along * far;
      }
      ask();
    }

    function ask(): void {
      if (isAsked) return;
      isAsked = true;
      requestAnimationFrame(step);
    }

    return {
      look: ({ hand: { x, y }, area: around, page }: Drag): void => {
        const next = { across: y >= around.top && y <= around.bottom ? edgeOf(x, around.left, around.right) : 0, along: x >= page.left && x <= page.right ? edgeOf(y, page.top, page.bottom) : 0 };
        if (next.across !== side.across || next.along !== side.along) since = last = performance.now();
        side = next;
        if (next.across || next.along) ask();
      },
      leave: (): void => void (side = { across: 0, along: 0 }),
    };
  })();

  // A card far from the screen gets its real height only when it comes near, one frame after the scroll.
  function scrolls(): void {
    if (!drag) return stopFlying();
    const again = (): void => {
      if (!drag) return;
      drag.columns = measure();
      drag.area = areaBox();
      const before = drag.spot;
      look(drag);
      if (drag.spot === before) makeRoom(drag);
    };
    again();
    requestAnimationFrame(again);
  }

  function stopFlying(): void {
    if (flying && !drag) hand.finish();
  }

  function begin(number: number, pressed: Point, event: PointerEvent): void {
    const [line, around, current] = [lineOf(number), area.value, list()];
    const card = current.lines.find((one) => one.number === number);
    swallowClick();
    if (!line || !around || !card || !canBegin()) return waiting?.abort();
    const seen = flying?.number === number ? seenOf() : null;
    if (!seen) putDown();
    const { left, top, width, height } = line.getBoundingClientRect();
    const from = seen ?? { left, top };
    // A card on its way is taken where it is seen now, and one in its place where it was pressed.
    const taken = seen ? { x: event.clientX, y: event.clientY } : pressed;
    const scroller = scrollerOf(around);
    frozen.value = current;
    drag = {
      held: { number, from: card.place, height },
      version: card.version,
      grip: { x: taken.x - from.left, y: taken.y - from.top },
      width,
      scroller,
      pointer: event.pointerId,
      hand: { x: event.clientX, y: event.clientY },
      samples: [],
      columns: measure(),
      area: areaBox(),
      page: scroller === document.scrollingElement ? { left: 0, right: innerWidth, top: 0, bottom: innerHeight } : scroller.getBoundingClientRect(),
      spot: null,
    };
    landingOf = null;
    lift(number, line, from, width, height);
    hand.hold({ right: 0, down: 0 });
    flying?.button.classList.add("held");
    around.classList.add("dragging");
    around.setPointerCapture(event.pointerId);
    follow(drag, event);
  }

  // Only a real drop gives a target. Everything else takes the card back, and sends nothing.
  function end(isDrop: boolean, now = performance.now()): void {
    waiting?.abort();
    waiting = null;
    const ended = drag;
    if (!ended) return;
    drag = null;
    clearTimeout(rest);
    edges.leave();
    const around = area.value;
    around?.classList.remove("dragging");
    if (around?.hasPointerCapture(ended.pointer)) around.releasePointerCapture(ended.pointer);
    if (outline.value) outline.value.hidden = true;
    const target = isDrop && ended.spot ? dropped(shown(), ended.held.number, ended.spot.place, ended.spot.before) : null;
    const speed = isDrop && ended.spot ? speedOf(ended.samples, now) : still;
    void settle(ended, isDrop && ended.spot !== null, speed, target);
  }

  async function settle({ held, version, columns }: Drag, isDrop: boolean, speed: { readonly right: number; readonly down: number }, target: Move | null): Promise<void> {
    const seen = seenOf();
    // Where each one is seen is already known. Reading the page here would work it out once more.
    const tops = new Map(columns.flatMap(({ cards }) => cards.map(({ number, top }) => [number, top] as const)));
    const before = [...moved].map(([number, { line, piece }]) => ({ number, line, piece, top: (tops.get(number) ?? 0) + piece.down() }));
    markTarget(null, 0);
    frozen.value = null;
    const sending = target ? send(held.number, target, version) : null;
    landingOf = held.number;
    await nextTick();
    keepHeight(held.number, held.height);
    // The page has its new places. Each card is seen where it was, and goes to its own.
    const places = before.map((one) => ({ ...one, now: one.line.isConnected ? one.line.getBoundingClientRect().top - one.piece.down() : null }));
    if (seen && !drag) fly(held.number, seen, held.height, isDrop ? landing : goingBack, speed);
    if (!drag) {
      for (const { number, piece, top, now } of places) {
        const own = moved.get(number);
        if (now === null) moved.delete(number);
        if (now === null || !own) continue;
        piece.goFrom({ down: top - now });
        own.to = Number.NaN;
        shift(number, 0, false);
      }
    }
    await sending;
    await nextTick();
    if (landingOf === held.number) landingOf = null;
  }

  // The browser gives a card that was just made its real height only after it draws it.
  function keepHeight(number: number, height: number): void {
    const line = lineOf(number);
    if (!line) return;
    line.style.height = `${height}px`;
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (flying?.button.closest("li") !== line) line.style.removeProperty("height");
    }));
  }

  function fly(number: number, seen: Seen, height: number, pace: typeof landing | typeof goingBack, speed: { readonly right: number; readonly down: number }): void {
    const line = lineOf(number);
    if (!line) return putDown();
    const { left, top, width } = line.getBoundingClientRect();
    const wasHeld = flying?.button.classList.contains("held") ?? false;
    if (!moves()) return putDown();
    // The new element begins as the old one was seen, and the old one leaves without a trace.
    const old = flying;
    if (old && old.button.closest("li") !== line) flying = null;
    lift(number, line, { left, top }, width, height);
    const button = buttonIn(line);
    if (button && wasHeld) {
      button.classList.add("held");
      void getComputedStyle(button, "::after").opacity;
      button.classList.remove("held");
    }
    hand.throwFrom(seen.left - left, seen.top - top, speed);
    hand.move({ to: inPlace, ...pace, ended: putDown });
  }

  // While the server didn't answer, only a refusal takes the card to another place.
  watch(list, async () => {
    if (drag) return list().lines.some(({ number }) => number === drag?.held.number) ? undefined : end(false);
    const number = landingOf;
    if (number === null) return;
    const line = lineOf(number);
    const before = line?.getBoundingClientRect();
    const seen = seenOf() ?? (before ? { left: before.left, top: before.top } : null);
    await nextTick();
    if (before) keepHeight(number, before.height);
    const after = lineOf(number)?.getBoundingClientRect();
    if (drag || !before || !after || !seen || (Math.abs(after.left - before.left) < 1 && Math.abs(after.top - before.top) < 1)) return;
    if (landingOf === number) fly(number, seen, before.height, goingBack, still);
  });

  const cancel = (): void => end(false);

  function take(event: PointerEvent, number: number): void {
    if (event.pointerType === "touch" || !event.isPrimary || event.button !== 0 || event.ctrlKey || drag) return;
    waiting?.abort();
    const own = new AbortController();
    waiting = own;
    const from = { x: event.clientX, y: event.clientY };
    const capture = { capture: true, signal: own.signal };
    const isOwn = (other: PointerEvent) => other.pointerId === event.pointerId;
    window.addEventListener("pointermove", (next) => {
      if (!isOwn(next)) return;
      // The button was let go where the page couldn't see it.
      if (!(next.buttons & 1)) return cancel();
      if (drag) return follow(drag, next);
      if (hasBegun(from, { x: next.clientX, y: next.clientY })) begin(number, from, next);
    }, capture);
    window.addEventListener("pointerup", (next) => {
      if (!isOwn(next)) return;
      if (drag) follow(drag, next);
      end(true, next.timeStamp);
    }, capture);
    window.addEventListener("pointercancel", (next) => isOwn(next) && cancel(), capture);
    window.addEventListener("lostpointercapture", (next) => isOwn(next) && drag && cancel(), capture);
    window.addEventListener("blur", cancel, { signal: own.signal });
    window.addEventListener("keydown", (key) => {
      if (!drag) return;
      stopEvent(key);
      if (key.key === "Escape") cancel();
    }, capture);
    window.addEventListener("scroll", scrolls, { ...capture, passive: true });
  }

  function leave(): void {
    end(false);
    mover.finishAll();
  }
  onDeactivated(leave);
  onUnmounted(leave);
  window.addEventListener("scroll", stopFlying, { capture: true, passive: true });
  onUnmounted(() => window.removeEventListener("scroll", stopFlying, { capture: true }));

  return { board, take, cancel };
}
