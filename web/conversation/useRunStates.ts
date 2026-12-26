import { computed, type ComputedRef, inject, type InjectionKey, provide, shallowRef, watch } from "vue";
import type { Ask } from "../connection.ts";
import { readRuns, type RunStates, runText } from "./run-state.ts";

type Look = { readonly ask: Ask; readonly bot: number; readonly runs: readonly number[]; readonly mark: string | null; readonly isConnected: boolean };
type TextOf = (run: number, prefix: string) => string | null;

const key: InjectionKey<TextOf> = Symbol("the states of the cards that started");

// Only the small card reads its text, so a minute that passes draws nothing else of the conversation.
export function provideRunStates(look: () => Look, clock: () => { readonly now: number; readonly isPaused: boolean }): void {
  const states = shallowRef<RunStates>(new Map());
  let looks = 0;
  watch(
    () => [look().bot, look().runs.join(","), look().mark, look().isConnected] as const,
    async () => {
      const { ask, bot, runs, isConnected } = look();
      const own = (looks += 1);
      if (!isConnected || !runs.length) return;
      const read = await readRuns(ask, bot, runs);
      if (read && own === looks) states.value = read;
    },
    { immediate: true },
  );
  provide(key, (run, prefix) => {
    const state = states.value.get(run);
    return state ? runText(state, prefix, clock().now, clock().isPaused) : null;
  });
}

export function useRunText(run: () => number | null, prefix: () => string): ComputedRef<string | null> {
  const textOf = inject(key, () => null);
  return computed(() => {
    const own = run();
    return own === null ? null : textOf(own, prefix());
  });
}
