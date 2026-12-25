<script setup lang="ts">
import { computed } from "vue";
import Icon from "../Icon.vue";
import BotPicture from "./BotPicture.vue";

const { members, size } = defineProps<{ readonly members: readonly number[]; readonly size: number; readonly isNew?: boolean }>();

const places = [
  [{ left: 0.21, top: 0.18 }],
  [{ left: -0.03, top: 0.18 }, { left: 0.45, top: 0.18 }],
  [{ left: -0.03, top: -0.02 }, { left: 0.45, top: 0.04 }, { left: 0.21, top: 0.44 }],
] as const;
const shown = computed(() => (places[Math.min(members.length, places.length) - 1] ?? []).flatMap(({ left, top }, index) => {
  const bot = members[index];
  return bot === undefined ? [] : [{ bot, place: { left: `${Math.round(left * size)}px`, top: `${Math.round(top * size)}px` } }];
}));
</script>

<template>
  <span class="picture ofRoom" :style="{ '--size': `${size}px` }" aria-hidden="true">
    <BotPicture v-for="{ bot, place } in shown" :key="bot" :bot="bot" :size="Math.round(size * 0.58)" :style="place" />
    <span v-if="!shown.length" class="emptyRoom" />
    <span v-if="isNew" class="mark new"><Icon name="check" /></span>
  </span>
</template>
