import { computed, shallowRef, watch } from "vue";
import type { Ask } from "../connection.ts";
import { createCardLabels, keysIn } from "./labels.ts";
import { boardRequests } from "./requests.ts";

export function useCardLabels(ask: Ask, texts: () => readonly string[], prefixes: () => readonly string[], mark: () => string | null) {
  const { labels, read } = createCardLabels(boardRequests(ask), shallowRef);
  const keys = computed(() => keysIn(texts(), prefixes()));
  watch([keys, mark], () => void read(keys.value ? keys.value.split(" ") : []), { immediate: true });
  return computed(() => labels.value);
}
