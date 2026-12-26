<script setup lang="ts">
import type { Face } from "../bots/motion.ts";
import type { Mark } from "./bot-row.ts";
import BotPicture from "./BotPicture.vue";
import { useWorkLight } from "./useWorkLight.ts";
import WorkLight from "./WorkLight.vue";

// Only plain values, as in ListRow.
const { figure, isClosed, bot, face } = defineProps<{ readonly bot: number; readonly name: string; readonly state: string; readonly figure: number; readonly mark: Mark | null; readonly face: Face; readonly isChosen: boolean; readonly isClosed: boolean }>();
const emit = defineEmits<{ open: [] }>();
const light = useWorkLight(() => bot, () => face);
</script>

<template>
  <button type="button" class="pin" :class="{ isBold: mark !== null, isLit: light }" :style="light ?? undefined" :aria-current="isChosen ? 'true' : undefined" @click="emit('open')">
    <WorkLight v-if="light" :bot="bot" />
    <BotPicture :bot="bot" :size="isClosed ? 42 : figure" :mark="mark" :face="face" is-live />
    <span class="name cut" :class="{ hidden: isClosed }" :title="name">{{ name }}</span><span class="hidden">, </span><span class="state cut" :class="{ hidden: isClosed }" :title="state">{{ state }}</span>
  </button>
</template>
