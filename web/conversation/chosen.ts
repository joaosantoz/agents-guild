import { shallowRef, triggerRef } from "vue";

export const chosenBot = shallowRef<number | null>(null);

export function showConversationOf(bot: number): void {
  chosenBot.value = bot;
  triggerRef(chosenBot);
}
