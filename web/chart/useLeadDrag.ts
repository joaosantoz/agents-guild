import { computed, nextTick, onUnmounted, type ShallowRef, shallowRef, watch } from "vue";
import type { BotView } from "../../contract/team.ts";
import { edgeOf, leanOf, type Point, type Sample, speedOf } from "../board/drag.ts";
import { inPlace, type Piece } from "../motion/mover.ts";
import { mover, wayOf } from "../motion/page.ts";
import { canDrag, createEdgeScroll, followPress, scrollerOf, swallowClick } from "../motion/press.ts";
import { aimOf } from "./changes.ts";
import { belowOf } from "./tree.ts";

type Options = {
  readonly area: Readonly<ShallowRef<HTMLElement | null>>;
  // The small card beside the pointer, which is always in the page.
  readonly card: Readonly<ShallowRef<HTMLElement | null>>;
  readonly bots: () => readonly BotView[];
  readonly canBegin: () => boolean;
  readonly drop: (bot: number, lead: number | null, version: number) => void;
};

type Held = { readonly bot: BotView; readonly below: number; readonly text: string };
type Drag = { readonly bot: BotView; readonly pointer: number; readonly scroller: Element; readonly piece: Piece; hand: Point; samples: readonly Sample[]; lead: number | null | undefined };
type Speed = { readonly right: number; readonly down: number };
type Thrown = { readonly bot: number; readonly piece: Piece; readonly from: Point; readonly speed: Speed; readonly isDrop: boolean };

// The values of the card of the board.
const ofLift = { seconds: 0.22 };
const ofRoom = 0.3;
const ofLean = { seconds: 0.3 };
const ofRest = { seconds: 0.4 };
const ofRelease = { seconds: 0.34 };
const paces = { size: ofRelease, lean: ofRelease };
const landing = { seconds: 0.38, damping: 0.8, paces };
const goingBack = { seconds: ofRoom, paces };
const lifted = 1.025;
const restsAfter = 70;
const beside = 14;
const still = { right: 0, down: 0 };

const centerOf = (element: Element): Point => {
  const { left, top, width, height } = element.getBoundingClientRect();
  return { x: left + width / 2, y: top + height / 2 };
};
const isMoving = () => wayOf(true) === "moves";
const pictureOf = (element: Element): Element => element.querySelector(".picture") ?? element;

export function useLeadDrag({ area, card, bots, canBegin, drop }: Options) {
  // The team doesn't change under the hand. What arrives is drawn when the hand lets go.
  const frozen = shallowRef<readonly BotView[] | null>(null);
  const held = shallowRef<Held | null>(null);
  const shown = computed(() => frozen.value ?? bots());
  const moving = new Map<number, { readonly piece: Piece; readonly element: HTMLElement }>();
  let drag: Drag | null = null;
  let press: AbortController | null = null;
  let thrown: Thrown | null = null;
  let seen: ReadonlyMap<number, Point> | null = null;
  let isMoved = false;
  let rest: ReturnType<typeof setTimeout> | undefined;

  const buttons = () => [...(area.value?.querySelectorAll<HTMLElement>("[data-bot]") ?? [])].map((element) => ({ id: Number(element.dataset["bot"]), element }));

  // Draws a change of the team. Each bot is seen where it was, also in the middle of a movement, and goes to its new place.
  async function draw(apply: () => void, isByHand: boolean): Promise<void> {
    isMoved ||= isByHand;
    if (seen) return apply();
    seen = new Map(buttons().map(({ id, element }) => [id, centerOf(pictureOf(element))]));
    apply();
    await nextTick();
    const [before, own, canMove] = [seen, thrown, isMoved && isMoving()];
    seen = null;
    thrown = null;
    isMoved = false;
    if (canMove) settle(before, own);
    else own?.piece.stop(inPlace);
  }

  function settle(before: ReadonlyMap<number, Point>, own: Thrown | null): void {
    const places = buttons().map(({ id, element }) => {
      const known = moving.get(id);
      const at = centerOf(pictureOf(element));
      const isSame = known?.element === element;
      const from = own?.bot === id ? own.from : before.get(id);
      return { id, element, known, right: (from?.x ?? at.x) - at.x + (isSame ? known.piece.right() : 0), down: (from?.y ?? at.y) - at.y + (isSame ? known.piece.down() : 0) };
    });
    for (const { id, element, known, right, down } of places) {
      const isOwn = own?.bot === id;
      if (!isOwn && !known && Math.abs(right) < 0.5 && Math.abs(down) < 0.5) continue;
      if (isOwn) known?.piece.stop(inPlace);
      const piece = isOwn ? own.piece : (known?.piece ?? mover.piece());
      if (isOwn) piece.throwFrom(right, down, own.speed);
      else {
        piece.shift(right - piece.right());
        piece.goFrom({ down });
      }
      piece.showIn(element);
      if (isOwn) element.classList.add("flying");
      moving.set(id, { piece, element });
      const ended = (): void => {
        element.classList.remove("flying");
        if (moving.get(id)?.piece === piece) moving.delete(id);
      };
      piece.move({ to: inPlace, ...(isOwn && own.isDrop ? landing : goingBack), ended });
    }
    if (own?.isDrop) showLines();
  }

  // The lines of the new tree appear after the bots began to move.
  function showLines(): void {
    const around = area.value;
    if (!around) return;
    around.classList.remove("settling");
    void around.offsetWidth;
    around.classList.add("settling");
  }

  function mark(lead: number | null | undefined): void {
    for (const one of area.value?.querySelectorAll(".target") ?? []) one.classList.remove("target");
    if (lead !== undefined) area.value?.querySelector(lead === null ? ".you" : `[data-bot="${lead}"]`)?.classList.add("target");
  }

  function leadAt({ x, y }: Point): number | null | undefined {
    const found = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-bot], .you");
    if (!found || !area.value?.contains(found)) return undefined;
    return found.dataset["bot"] === undefined ? null : Number(found.dataset["bot"]);
  }

  function aim(now: Drag): void {
    const { lead, text } = aimOf(now.bot, leadAt(now.hand), shown.value);
    if (lead !== now.lead) mark(lead);
    now.lead = lead;
    if (held.value && held.value.text !== text) held.value = { ...held.value, text };
  }

  // Below and to the right of the pointer, and above it at the bottom of the window.
  function besideOf({ x, y }: Point): Speed {
    const [width, height] = [card.value?.offsetWidth ?? 0, card.value?.offsetHeight ?? 0];
    return { right: Math.max(0, Math.min(x + beside, innerWidth - width)), down: y + beside + height > innerHeight ? y - beside - height : y + beside };
  }

  function lean({ piece, hand }: Drag, degrees: number, pace: { readonly seconds: number }): void {
    if (isMoving()) piece.move({ to: { ...inPlace, ...besideOf(hand), size: lifted, lean: degrees }, seconds: ofRoom, paces: { size: ofLift, lean: pace }, ended: () => {} });
  }

  function follow(now: Drag, event: PointerEvent): void {
    now.hand = { x: event.clientX, y: event.clientY };
    now.samples = [...now.samples.slice(-20), { ...now.hand, at: event.timeStamp }];
    now.piece.hold(besideOf(now.hand));
    lean(now, leanOf(speedOf(now.samples, event.timeStamp).right), ofLean);
    clearTimeout(rest);
    rest = setTimeout(() => drag === now && lean(now, 0, ofRest), restsAfter);
    aim(now);
    const { top, bottom, left, right } = now.scroller === document.scrollingElement ? { top: 0, left: 0, bottom: innerHeight, right: innerWidth } : now.scroller.getBoundingClientRect();
    edges.look({ across: 0, along: now.hand.x >= left && now.hand.x <= right ? edgeOf(now.hand.y, top, bottom) : 0 });
  }

  const edges = createEdgeScroll(() => drag !== null, ({ along }) => drag && (drag.scroller.scrollTop += along));

  function begin(number: number, event: PointerEvent): void {
    const team = bots();
    const bot = team.find(({ id }) => id === number);
    swallowClick();
    if (!bot || !area.value || !card.value || !canBegin()) return press?.abort();
    const below = belowOf(number, team);
    frozen.value = team;
    held.value = { bot, below: below.size - 1, text: "" };
    drag = { bot, pointer: event.pointerId, scroller: scrollerOf(area.value), piece: mover.piece(), hand: { x: event.clientX, y: event.clientY }, samples: [], lead: undefined };
    for (const { id, element } of buttons()) element.classList.toggle("isLeaving", below.has(id));
    area.value.classList.add("dragging");
    area.value.setPointerCapture(event.pointerId);
    card.value.showPopover();
    drag.piece.showIn(card.value);
    const now = drag;
    follow(now, event);
    // The card has its words, and so its size, only after the page is drawn.
    void nextTick(() => drag === now && now.piece.hold(besideOf(now.hand)));
  }

  // Only a real drop on a new lead changes the team. Everything else takes the bot back.
  function end(isDrop: boolean, at = performance.now()): void {
    press?.abort();
    press = null;
    const ended = drag;
    if (!ended) return;
    drag = null;
    clearTimeout(rest);
    edges.leave();
    const around = area.value;
    const lead = isDrop ? ended.lead : undefined;
    const isChange = lead !== undefined;
    if (card.value) {
      thrown = { bot: ended.bot.id, piece: ended.piece, from: centerOf(pictureOf(card.value)), speed: isChange ? speedOf(ended.samples, at) : still, isDrop: isChange };
      if (card.value.matches(":popover-open")) card.value.hidePopover();
    }
    around?.classList.remove("dragging");
    if (around?.hasPointerCapture(ended.pointer)) around.releasePointerCapture(ended.pointer);
    mark(undefined);
    for (const { element } of buttons()) element.classList.remove("isLeaving");
    void draw(() => {
      frozen.value = null;
      held.value = null;
      if (isChange) drop(ended.bot.id, lead, ended.bot.lead.version);
    }, true).then(() => focus(ended.bot.id));
  }

  const focus = (bot: number): void => area.value?.querySelector<HTMLElement>(`[data-bot="${bot}"]`)?.focus({ preventScroll: true });
  const cancel = (): void => end(false);

  function take(event: PointerEvent): void {
    const bot = (event.target as Element).closest<HTMLElement>("[data-bot]")?.dataset["bot"];
    if (bot === undefined || !canDrag(event) || drag) return;
    press?.abort();
    press = followPress(event, { isDragging: () => drag !== null, begin: (_, next) => begin(Number(bot), next), follow: (next) => drag && follow(drag, next), end, scrolls: () => drag && aim(drag) });
  }

  // The bot in the hand was removed.
  watch(bots, (team) => drag && !team.some(({ id }) => id === drag?.bot.id) && cancel());
  onUnmounted(() => {
    cancel();
    for (const { piece } of moving.values()) piece.finish();
  });

  return { shown, held, draw, take, cancel, focus };
}
