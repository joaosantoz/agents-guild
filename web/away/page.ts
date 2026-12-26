import { onMounted, onUnmounted, shallowRef, watch } from "vue";
import type { Ask } from "../connection.ts";
import { createAwayReading, nothingRead } from "./model.ts";
import { createPresence } from "./presence.ts";
import { readAway, sayPresent } from "./requests.ts";

// The page itself scrolls a conversation to its end while nobody is there, so an event of scroll says nothing about the user.
const actions = ["pointerdown", "keydown", "wheel", "touchmove"] as const;

export function useAway(ask: Ask, team: () => string | null) {
  const away = shallowRef(nothingRead);
  const reading = createAwayReading(() => readAway(ask), (next) => (away.value = next));
  const act = createPresence({ send: () => sayPresent(ask), now: Date.now, onAnswer: ({ absenceEndedAtMilliseconds }) => void reading.absenceEnded(absenceEndedAtMilliseconds) });
  const acted = ({ isTrusted }: Event): void => {
    if (isTrusted && team() !== null) void act();
  };

  watch(team, (id) => id !== null && void reading.refresh(), { immediate: true });
  onMounted(() => actions.forEach((name) => window.addEventListener(name, acted, { capture: true, passive: true })));
  onUnmounted(() => actions.forEach((name) => window.removeEventListener(name, acted, { capture: true })));
  return { away, refresh: () => void reading.refresh() };
}
