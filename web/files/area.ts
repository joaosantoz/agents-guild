import { inject, type InjectionKey, nextTick, provide, type Ref } from "vue";
import { createOpener } from "./lasting.ts";

type End = Pick<Parameters<typeof createOpener>[0], "isAtEnd" | "toEnd" | "measure">;

const key: InjectionKey<ReturnType<typeof createOpener>> = Symbol("the area that scrolls the messages");

// A picture changes the height of a message after it was drawn, and what is read stays in its place.
export function provideArea(area: Readonly<Ref<HTMLElement | null>>, end: End): void {
  provide(key, createOpener({ ...end, area: () => area.value, drawn: () => nextTick() }));
}

export const useArea = () => inject(key, null);
