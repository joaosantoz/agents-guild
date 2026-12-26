import { nextTick, onActivated, onMounted, onUnmounted, type Ref, watch } from "vue";
import { createRiser, type Item, newestOf, ofClosing, type Rise, riseOf, riseOfQuestion, shownOf } from "./arrivals.ts";
import type { Way } from "./opening.ts";
import { mover, takeSending, wayOf } from "./page.ts";

type Options = {
  readonly area: Readonly<Ref<HTMLElement | null>>;
  readonly items: () => readonly Item[];
  // Another value is another conversation, or one that began again. It is null until the page has read it.
  readonly place: () => string | null;
  // Changes when a question can appear or leave.
  readonly question?: () => string;
  readonly isConnected: () => boolean;
  readonly isAtEnd: () => boolean;
  readonly toEnd: () => void;
};

// The page reads the conversation every two seconds, so this is how long what it missed can take.
const settling = 2500;
const scrolling = 200;
// A message that joins a sign changes only its text.
const news = ".said, .sign, .waitingOne:not(.ofSign > *), .asks, .questionBox";
const openPermission = "section.permission";
const openBox = "section.permission, .questionBox";
const keysOf = (all: readonly Item[]) => all.map(({ key }) => key);
const isQuestion = (one: HTMLElement): boolean => one.matches(".asks, .questionBox");

// A box that closed is smaller, so what is above it goes down to its new place. "before" is where the top of the box was. It says if it moves.
export type Closing = (before: number, box: HTMLElement, way: Way) => boolean;

// What is new in a conversation or in a room comes out from behind the field. Called after the other watchers of the area, which take it to its end.
export function useArrivals({ area, items, place, question = () => "", isConnected, isAtEnd, toEnd }: Options): Closing {
  const riser = createRiser(mover);
  // A message can leave the queue before the page reads it in the conversation. It isn't new when it comes back.
  let known = { place: place(), seen: new Set(keysOf(items())) };
  let settledAt = performance.now() + settling;
  let scrolledAt = -scrolling;

  const unsettle = (): void => {
    settledAt = performance.now() + settling;
    riser.finish();
  };
  const isSelecting = (): boolean => {
    const selection = document.getSelection();
    return Boolean(selection && !selection.isCollapsed && area.value?.contains(selection.anchorNode));
  };
  const scrolls = (): void => {
    scrolledAt = performance.now();
    riser.finish();
  };
  const selects = (): void => {
    if (isSelecting()) riser.finish();
  };
  // The scroll bar and the keys leave no other sign. What the page scrolls by itself ends at the end.
  const leavesEnd = ({ currentTarget }: Event): void => {
    const { scrollHeight, scrollTop, clientHeight } = currentTarget as HTMLElement;
    if (scrollHeight - scrollTop - clientHeight > 1) scrolls();
  };
  const seen = (): void => {
    if (document.visibilityState === "visible") unsettle();
  };

  watch(isConnected, unsettle);
  onActivated(unsettle);
  onMounted(() => {
    for (const name of ["wheel", "touchmove"] as const) area.value?.addEventListener(name, scrolls, { passive: true });
    area.value?.addEventListener("scroll", leavesEnd, { passive: true });
    document.addEventListener("selectionchange", selects);
    document.addEventListener("visibilitychange", seen);
  });
  onUnmounted(() => {
    document.removeEventListener("selectionchange", selects);
    document.removeEventListener("visibilitychange", seen);
    riser.finish();
  });

  watch([() => keysOf(items()).join(" "), place, question], async () => {
    const next = { place: place(), items: items() };
    const isSame = next.place === known.place;
    const added = isSame ? newestOf(known.seen, next.items) : [];
    const wasThere = known.place !== null && isSame;
    known = { place: next.place, seen: new Set([...(isSame ? known.seen : []), ...keysOf(next.items)]) };
    const [element, talk] = [area.value, area.value?.querySelector<HTMLElement>(".talk")];
    if (!element?.clientHeight || !talk) return;
    const before = new Set(element.querySelectorAll<HTMLElement>(news));
    const above = [...before].at(-1);
    const top = above?.getBoundingClientRect().top ?? 0;
    const hadBox = element.querySelector(openBox) !== null;
    const isSentByHand = added.some(({ by }) => by === "user") && takeSending();
    const beforeDrawing = { way: wayOf(true), isAtEnd: isAtEnd(), isSettled: wasThere && isConnected() && performance.now() > settledAt, isReading: isSelecting() || performance.now() - scrolledAt < scrolling, isSentByHand };
    await nextTick();
    const hasNow = element.querySelector(openPermission) !== null;
    if (hasNow) riser.finish();
    const moment = { ...beforeDrawing, hasPermission: hadBox || hasNow };
    const fresh = [...element.querySelectorAll<HTMLElement>(news)].filter((one) => !before.has(one));
    const rise: Rise = fresh.some(isQuestion) && !added.length ? riseOfQuestion(moment) : riseOf(added, moment);
    const shown = shownOf(fresh, isQuestion);
    if (!shown || rise.way === "still") return;
    toEnd();
    const far = above?.isConnected ? top - above.getBoundingClientRect().top : shown.getBoundingClientRect().height;
    // While it moves, what is below the end doesn't make the area longer.
    const cover = talk.parentElement;
    if (rise.way === "moves" && cover) cover.style.overflowY = "clip";
    riser.rise(talk, shown, far, rise, () => cover?.style.removeProperty("overflow-y"));
  });

  return (before, box, way) => {
    const talk = area.value?.querySelector<HTMLElement>(".talk");
    if (!talk || way !== "moves" || !isAtEnd() || isSelecting() || performance.now() - scrolledAt < scrolling) return false;
    toEnd();
    riser.rise(talk, null, before - box.getBoundingClientRect().top, { way, seconds: ofClosing, fades: false }, () => {});
    return true;
  };
}
