<script setup lang="ts">
import { computed } from "vue";
import type { LimitsOfAgent } from "../../contract/usage.ts";
import { limitRow, type LimitLine } from "./limits.ts";

const { limits, now } = defineProps<{ readonly limits: readonly LimitsOfAgent[]; readonly now: number }>();

const rows = computed(() => limits.map((one) => limitRow(one, now)));

function usedClass({ percent, tone }: LimitLine): string | null {
  if (percent === null) return "details";
  return tone === "normal" ? null : "review";
}
</script>

<template>
  <div class="heading">
    <h3>Limits of the account</h3>
    <p class="details">The same in all projects.</p>
  </div>
  <ul v-if="rows.length" class="agents" aria-label="Limits of the account">
    <li v-for="{ agent, details, isOld, lines } in rows" :key="agent">
      <div class="who">
        <p class="title">{{ agent }}</p>
        <p :class="['details', { review: isOld }]">{{ details }}</p>
        <p v-if="!lines" class="details end">Not known</p>
      </div>
      <ul v-if="lines" class="limits">
        <li v-for="(line, index) in lines" :key="index">
          <span class="name">{{ line.name }}</span>
          <span :class="['used', usedClass(line)]">{{ line.used }}</span>
          <span :class="['bar', line.tone]" aria-hidden="true"><span :style="{ width: `${line.percent ?? 0}%` }"></span></span>
          <span class="resets details">{{ line.resets }}</span>
        </li>
      </ul>
    </li>
  </ul>
</template>
