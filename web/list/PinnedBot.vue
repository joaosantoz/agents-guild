<script setup lang="ts">
import type { Face } from "../bots/motion.ts";
import type { Mark } from "./bot-row.ts";
import BotPicture from "./BotPicture.vue";

// Only plain values, as in ListRow.
const { figure, isClosed } = defineProps<{ readonly bot: number; readonly name: string; readonly state: string; readonly figure: number; readonly mark: Mark | null; readonly face: Face; readonly isChosen: boolean; readonly isClosed: boolean }>();
const emit = defineEmits<{ open: [] }>();
</script>

<template>
  <button type="button" class="pin" :class="{ isBold: mark !== null }" :aria-current="isChosen ? 'true' : undefined" @click="emit('open')">
    <BotPicture :bot="bot" :size="isClosed ? 42 : figure" :mark="mark" :face="face" is-live />
    <span class="name cut" :class="{ hidden: isClosed }" :title="name">{{ name }}</span><span class="hidden">, </span><span class="state cut" :class="{ hidden: isClosed }" :title="state">{{ state }}</span>
  </button>
</template>
