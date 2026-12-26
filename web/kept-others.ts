import { onScopeDispose, shallowRef } from "vue";
import { keptTexts } from "./kept-page.ts";
import type { OtherText } from "./kept-texts.ts";

// What other tabs kept of a place when it opened here. A text that another tab begins later never appears under who is writing.
export function useOtherTexts(team: string, name: string) {
  const others = shallowRef(keptTexts.others(team, name));

  function follow(): void {
    const present = new Map(keptTexts.others(team, name).map((one) => [one.slot, one]));
    others.value = others.value.flatMap(({ slot }) => present.get(slot) ?? []);
  }

  addEventListener("storage", follow);
  onScopeDispose(() => removeEventListener("storage", follow));

  return {
    others,
    change: (other: OtherText, content: unknown): void => {
      keptTexts.changeOther(team, other, content);
      follow();
    },
  };
}
