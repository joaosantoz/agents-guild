<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import type { BotView } from "../../contract/team.ts";
import { useActive } from "../projects/active.ts";
import { shownWork } from "../team/background.ts";
import WorkList from "../team/WorkList.vue";

const { bot, areAgentsLive } = defineProps<{ readonly bot: BotView; readonly areAgentsLive: boolean }>();

// The clock is here, so that the messages above aren't drawn again each second.
const now = ref(Date.now());
const isActive = useActive();
const clock = setInterval(() => {
  if (isActive.value) now.value = Date.now();
}, 1000);
onUnmounted(() => clearInterval(clock));

const work = computed(() => shownWork(bot, areAgentsLive, now.value));
</script>

<template>
  <p v-if="work.kind === 'text'" class="details underEntries">{{ work.text }}</p>
  <div v-else class="underEntries">
    <h3>In the background</h3>
    <WorkList :lines="work.first" />
    <details v-if="work.more">
      <summary>{{ work.more }} more</summary>
      <WorkList :lines="work.rest" />
      <p v-if="work.unlisted" class="details">and {{ work.unlisted }} more</p>
    </details>
  </div>
</template>
