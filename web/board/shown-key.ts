import { shallowRef } from "vue";
import { createShownKey } from "./card-box.ts";

export const shownKey = shallowRef<HTMLElement | null>(null);
export const keyBox = createShownKey(shownKey);
