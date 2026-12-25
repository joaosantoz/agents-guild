import { inject, type InjectionKey, nextTick, provide, type Ref } from "vue";
import { openPlaces, type Opening } from "./lasting.ts";

type End = { readonly isAtEnd: () => boolean; readonly toEnd: () => void; readonly measure: () => void };
type Open = (opening: Opening) => void;

const key: InjectionKey<Open> = Symbol("the area that scrolls the messages");

// A picture changes the height of a message after it was drawn, and what is read stays in its place.
export function provideArea(area: Readonly<Ref<HTMLElement | null>>, { isAtEnd, toEnd, measure }: End): void {
  let waiting: Opening[] = [];
  let isOpening = false;

  // The places of many messages can open at the same time. One by one, each would count the height of the others too.
  async function openAll(): Promise<void> {
    isOpening = true;
    await Promise.resolve();
    while (waiting.length) {
      const openings = waiting;
      waiting = [];
      if (area.value) await openPlaces(area.value, openings, isAtEnd() ? toEnd : null, nextTick);
      else openings.forEach(({ redraw }) => redraw());
    }
    isOpening = false;
    measure();
  }

  provide(key, (opening) => {
    waiting.push(opening);
    if (!isOpening) void openAll();
  });
}

export const useArea = (): Open | null => inject(key, null);
