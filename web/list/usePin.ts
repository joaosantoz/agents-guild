import { computed, type ComputedRef, type Ref, ref, watch } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { pinBot } from "../team/requests.ts";
import { fullText, type Pin, pinOf } from "./pins.ts";

export type PinModel = { readonly pin: ComputedRef<Pin>; readonly problem: ComputedRef<string | null>; readonly isSending: Readonly<Ref<boolean>>; readonly press: () => Promise<boolean> };

// "press" says if it was done. The place of the bot changes only with the state of the server, the same in every tab.
export function usePin(ask: Ask, bot: () => BotView, bots: () => readonly BotView[], project: () => string | null): PinModel {
  const pin = computed(() => pinOf(bot(), bots()));
  const refused = ref<string | null>(null);
  const isSending = ref(false);
  watch(() => `${pin.value.action} ${pin.value.isFull}`, () => (refused.value = null));

  async function press(): Promise<boolean> {
    const { action, isFull } = pin.value;
    if (isSending.value || isFull) return false;
    isSending.value = true;
    refused.value = null;
    const sent = await pinBot(ask, bot().id, action);
    isSending.value = false;
    // The state can show that it was done before a lost answer ends.
    if (sent.kind === "done" || pin.value.action !== action) return true;
    refused.value = sent.refusal.code === "too_many_pinned" ? fullText(project()) : sent.refusal.message;
    return false;
  }

  return { pin, problem: computed(() => (pin.value.isFull ? fullText(project()) : refused.value)), isSending, press };
}
