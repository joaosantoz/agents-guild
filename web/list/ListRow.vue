<script setup lang="ts">
import { computed } from "vue";
import Icon, { type IconName } from "../Icon.vue";
import type { Face } from "../bots/motion.ts";
import type { Mark } from "./bot-row.ts";
import BotPicture from "./BotPicture.vue";
import RoomPicture from "./RoomPicture.vue";
import { useWorkLight } from "./useWorkLight.ts";
import WorkLight from "./WorkLight.vue";

// Only plain values, and no slots: a row whose values are the same isn't drawn again when the state arrives.
const { name, state, members, isChosen, bot, face } = defineProps<{
  readonly name: string;
  readonly state: string;
  readonly text: string;
  readonly right: string;
  readonly rightSpoken: string;
  readonly icon: IconName | null;
  readonly bot: number | null;
  readonly members: string;
  readonly mark: Mark | null;
  readonly face: Face;
  readonly isChosen: boolean;
  readonly isStrong: boolean;
  readonly isClosed: boolean;
}>();
const emit = defineEmits<{ open: [] }>();

const light = useWorkLight(() => bot ?? 0, () => (bot === null ? "awake" : face));
const ofRoom = computed(() => members.split(" ").filter(Boolean).map(Number));
</script>

<template>
  <button type="button" class="listRow" :class="{ isBold: mark !== null, isStrong, isLit: light }" :style="light ?? undefined" :aria-current="isChosen ? 'true' : undefined" @click="emit('open')">
    <WorkLight v-if="light && bot !== null" :bot="bot" />
    <BotPicture v-if="bot !== null" :bot="bot" :size="38" :mark="mark" :face="face" is-live />
    <RoomPicture v-else :members="ofRoom" :size="38" :is-new="mark === 'new'" />
    <span class="words" :class="{ hidden: isClosed }">
      <span class="first"><span class="name">{{ name }}</span><span v-if="state" class="hidden">, {{ state }}</span><span v-if="right" class="right"><span aria-hidden="true">{{ right }}</span></span></span>
      <span class="second"><Icon v-if="icon" :name="icon" /><span class="cut" :title="text" :aria-hidden="text.toLowerCase() === state ? 'true' : undefined">{{ text }}</span><span v-if="rightSpoken" class="hidden">, {{ rightSpoken }}</span></span>
    </span>
  </button>
</template>
