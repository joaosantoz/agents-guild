<script setup lang="ts">
import { computed } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import { segments } from "./mentions.ts";
import { placeNames } from "./text.ts";

const { text, prefixes, labels } = defineProps<{ readonly text: string; readonly prefixes: readonly string[]; readonly labels: ReadonlyMap<string, CardLabel> }>();
const emit = defineEmits<{ open: [label: CardLabel] }>();

const parts = computed(() => segments(text, prefixes).map((part) => ({ text: part.text, label: part.key === null ? undefined : labels.get(part.key) })));
</script>

<template>
  <span><template v-for="(part, index) in parts" :key="index"><button v-if="part.label" type="button" class="mention" @click="emit('open', part.label)">{{ part.text }} · {{ part.label.title }} · {{ placeNames[part.label.place] }}</button><template v-else>{{ part.text }}</template></template></span>
</template>
