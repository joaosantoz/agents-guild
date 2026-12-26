import { computed, type ComputedRef, ref } from "vue";
import { cssColorOf } from "../bots/colors.ts";
import { useLook } from "../bots/looks.ts";
import type { Face } from "../bots/motion.ts";
import { theme } from "../bots/stage.ts";
import { isBusy } from "../bots/tools.ts";
import { isStoredLit, saveLit, shareOf } from "./light.ts";

export const isLit = ref(isStoredLit(localStorage));

export function changeLight(isOn: boolean): void {
  isLit.value = isOn;
  saveLit(isOn, localStorage);
}

// What a row needs to light up its bot, or null while the bot doesn't work or the user didn't ask for it.
export function useWorkLight(bot: () => number, face: () => Face, place: "row" | "stand" = "row"): ComputedRef<Readonly<Record<string, string>> | null> {
  const look = useLook(bot);
  return computed(() => {
    if (!isLit.value || !isBusy(face())) return null;
    const { color } = look.value;
    return { "--own": cssColorOf(color), "--share": `${shareOf(color, theme.value, place)}%`, "--share-open": `${shareOf(color, theme.value, "open")}%` };
  });
}
