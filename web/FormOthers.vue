<script setup lang="ts">
import { computed } from "vue";
import { useOtherTexts } from "./kept-others.ts";
import type { OtherText } from "./kept-texts.ts";
import { partsOf } from "./other-texts.ts";
import OtherTab from "./OtherTab.vue";

// "own" is what the form has when it opens. A line doesn't come and go while the user writes.
const { team, place, names, own, textsIn, now } = defineProps<{
  readonly team: string;
  readonly place: string;
  readonly names: Readonly<Record<string, string | null>>;
  readonly own: Readonly<Record<string, unknown>>;
  readonly textsIn: (content: unknown) => { readonly texts: Readonly<Record<string, unknown>>; readonly writtenAt: number } | null;
  readonly now: number;
}>();
const emit = defineEmits<{ discarded: [] }>();

const { others, change } = useOtherTexts(team, place);
const opened = { ...own };
const lines = computed(() =>
  others.value.flatMap((other) => {
    const kept = textsIn(other.content);
    const parts = kept ? partsOf(names, kept.texts, opened) : [];
    return kept && parts.length ? [{ other, at: kept.writtenAt, parts }] : [];
  }),
);

function discard(other: OtherText): void {
  change(other, null);
  emit("discarded");
}
</script>

<template>
  <OtherTab v-for="{ other, at, parts } in lines" :key="other.slot" :at="at" :now="now" :parts="parts" @discard="discard(other)" />
</template>
