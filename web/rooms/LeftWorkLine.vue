<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import { useActive } from "../projects/active.ts";
import { oldestOf } from "../team/background.ts";
import type { LeftWork } from "./left-work.ts";

const { left } = defineProps<{ readonly left: LeftWork }>();
const emit = defineEmits<{ open: [bot: number] }>();

// The clock is here, so that the messages aren't drawn again each second.
const now = ref(Date.now());
const isActive = useActive();
const clock = setInterval(() => {
  if (isActive.value && left.running.length) now.value = Date.now();
}, 1000);
onUnmounted(() => clearInterval(clock));

const oldest = computed(() => oldestOf(left.running, left.running.length, now.value));
</script>

<template>
  <div class="leftWork">
    <p v-if="oldest" class="background">
      <strong>In the background</strong>
      {{ " " }}
      <span class="oldest"><span class="name" :title="oldest.name">{{ oldest.name }}</span>{{ " " }}<span class="since">{{ oldest.since }}</span></span>
    </p>
    <p v-else-if="!left.isLastText" class="details">The result of the work in the background, if there is one, is below or in:</p>
    <button type="button" class="link" :aria-label="`Show the conversation of ${left.name}`" @click="emit('open', left.bot)">Conversation</button>
  </div>
</template>
