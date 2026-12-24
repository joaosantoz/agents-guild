import { shallowRef, triggerRef } from "vue";
import type { Target } from "./target.ts";

export const chosenBot = shallowRef<number | null>(null);
export type SavedText = { readonly text: string; readonly note: string };

export const chosenSaved = shallowRef<SavedText | null>(null);
export const chosenTarget = shallowRef<Target | null>(null);

export function showConversationOf(bot: number, target: Target | null = null, saved: SavedText | null = null): void {
  chosenSaved.value = saved;
  chosenTarget.value = target;
  chosenBot.value = bot;
  triggerRef(chosenBot);
}
