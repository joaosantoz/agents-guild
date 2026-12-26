<script setup lang="ts">
import { computed, onActivated, onDeactivated, onUnmounted, ref, shallowRef, watch } from "vue";
import type { Ask } from "../connection.ts";
import LimitList from "./LimitList.vue";
import { createReading, nothingRead } from "./reading.ts";
import { askUsage } from "./requests.ts";
import { failureText, hasNoBots, type Period, periods, periodText, sumNotes, tableOf } from "./table.ts";
import TokenTable from "./TokenTable.vue";
import { unlessRefused } from "../refused.ts";

const { project, mark, isShown, ask } = defineProps<{ readonly project: number | null; readonly mark: string | null; readonly isShown: boolean; readonly ask: Ask }>();
const period = defineModel<Period>("period", { required: true });

const minute = 60_000;
const opened = shallowRef<ReadonlySet<number>>(new Set());
const reading = shallowRef(nothingRead);
const { refresh, tick } = createReading(() => askUsage(ask, project), () => performance.now(), (next) => (reading.value = next));
const isActive = ref(true);
const isPageVisible = ref(document.visibilityState === "visible");
const isSeen = computed(() => isShown && isActive.value && isPageVisible.value);

const view = computed(() => reading.value.view);
const usage = computed(() => view.value?.usage ?? null);
const readUsage = computed(() => (usage.value?.kind === "ready" || usage.value?.kind === "old" ? usage.value : null));
const removed = computed(() => new Set(readUsage.value?.bots.filter(({ isRemoved }) => isRemoved).map(({ bot }) => bot)));
const table = computed(() => readUsage.value && tableOf(readUsage.value, period.value, reading.value.now));
const failure = computed(() => readUsage.value && table.value && failureText(readUsage.value, table.value, reading.value.now));

function look(): void {
  isPageVisible.value = document.visibilityState === "visible";
}

document.addEventListener("visibilitychange", look);
onUnmounted(() => document.removeEventListener("visibilitychange", look));
onActivated(() => (isActive.value = true));
onDeactivated(() => (isActive.value = false));

watch(() => [isSeen.value, mark] as const, () => {
  if (isSeen.value) void refresh();
}, { immediate: true });
watch(isSeen, (isNowSeen, _, onCleanup) => {
  if (!isNowSeen) return;
  const timer = setInterval(() => {
    tick();
    void refresh();
  }, minute);
  onCleanup(() => clearInterval(timer));
}, { immediate: true });
</script>

<template>
  <template v-if="view">
    <LimitList :limits="view.limits" :now="reading.now" />
    <h3 class="second">Tokens of each bot</h3>
    <p v-if="usage?.kind === 'noProject'" class="empty">Create a project in Team first.</p>
    <p v-else-if="usage?.kind === 'firstReading'" class="empty" role="status">Reading what the agents saved. The first time can take some minutes.</p>
    <p v-else-if="usage?.kind === 'neverRead'" class="problem since" role="status">The app couldn't read the numbers.</p>
    <p v-else-if="readUsage && hasNoBots(readUsage)" class="empty">No bots in this project.</p>
    <template v-else-if="readUsage && table">
      <p v-if="failure" class="problem since" role="status">{{ failure }}</p>
      <div class="choose">
        <div class="periods" role="group" aria-label="Period">
          <button v-for="(name, key) in periods" :key="key" type="button" :aria-pressed="period === key" @click="period = key">{{ name }}</button>
        </div>
        <p class="details since">{{ periodText(readUsage, period, reading.now) }}</p>
      </div>
      <TokenTable v-if="table.rows.length" v-model:opened="opened" :table="table" :removed="removed" />
      <p v-else class="empty">No bots in this project.</p>
      <template v-if="table.rows.length">
        <p v-for="note in sumNotes(readUsage)" :key="note" class="details explains">{{ note }}</p>
        <p class="details explains">The highest input plus output comes first, and the line under a name is its part of the team. Input is what the model read for the first time. Cached is what it read again. The numbers of a bot include its subagents and the conversations that you open in its folder.</p>
      </template>
    </template>
  </template>
  <div v-else-if="!reading.problem" aria-hidden="true">
    <div class="shape title"></div>
    <div class="shape limit"></div>
    <div class="shape title"></div>
    <div v-for="row in 5" :key="row" class="shape row"></div>
  </div>
  <template v-if="unlessRefused(reading.problem)">
    <p class="problem since" role="alert">{{ reading.problem }}</p>
    <div class="actions">
      <button type="button" @click="refresh">Try again</button>
    </div>
  </template>
</template>
