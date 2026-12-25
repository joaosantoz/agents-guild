import { computed, type ComputedRef, inject, type InjectionKey, provide, shallowRef } from "vue";
import type { TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { changeLook } from "../team/requests.ts";
import { cssColorOf } from "./colors.ts";
import { createLookChoices, type Look, lookOf } from "./choice.ts";

export type Looks = ReturnType<typeof createLookChoices>;

const key: InjectionKey<Looks> = Symbol("the looks of the bots");

export function provideLooks({ ask, team }: { readonly ask: Ask; readonly team: () => TeamView | null }): Looks {
  const saved = computed(() => new Map((team()?.bots ?? []).map(({ id, look }) => [id, look])));
  const looks = createLookChoices({
    savedOf: (bot) => saved.value.get(bot) ?? null,
    send: (bot, request) => changeLook(ask, bot, request),
    after: (milliseconds, work) => {
      const timer = setTimeout(work, milliseconds);
      return () => clearTimeout(timer);
    },
    box: shallowRef,
  });
  provide(key, looks);
  return looks;
}

export const useLooks = (): Looks | null => inject(key, null);

// The state arrives many times a second, and a picture is made again only when its class or its color is another.
export function useLook(bot: () => number): ComputedRef<Look> {
  const looks = useLooks();
  return computed((previous) => {
    const next = looks?.lookOf(bot()) ?? lookOf(bot(), null);
    return previous?.class === next.class && previous.color === next.color ? previous : next;
  });
}

export function useColors(): (bot: number) => string {
  const looks = useLooks();
  return (bot) => cssColorOf((looks?.lookOf(bot) ?? lookOf(bot, null)).color);
}
