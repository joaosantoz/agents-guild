<script setup lang="ts">
import { ref } from "vue";
import type { Ask } from "../connection.ts";
import TaskChanges from "../tasks/TaskChanges.vue";
import type { AgentRow } from "./rows.ts";

defineProps<{ readonly rows: readonly AgentRow[]; readonly ask: Ask }>();
defineEmits<{ open: [row: AgentRow] }>();

const shown = ref<ReadonlySet<string>>(new Set());

function toggle(key: string): void {
  shown.value = shown.value.has(key) ? new Set([...shown.value].filter((other) => other !== key)) : new Set([...shown.value, key]);
}
</script>

<template>
  <ul class="list">
    <li v-for="row in rows" :key="row.key" class="row" :class="{ unreachable: !row.isReachable }">
      <div class="what">
        <p class="title" :title="row.title">{{ row.title }}</p>
        <p class="details">{{ row.details.join(" · ") }}</p>
        <p v-if="row.message" class="message">{{ row.message }}</p>
      </div>
      <div class="state">
        <p class="situation" :class="row.situation">{{ row.text }}</p>
        <p class="details">
          <span v-if="!row.isReachable">Unreachable<template v-if="row.elapsed"> · </template></span>{{ row.elapsed }}
        </p>
      </div>
      <button v-if="row.isTask" type="button" class="toggle" :aria-expanded="shown.has(row.key)" :disabled="!row.isReachable && !shown.has(row.key)" @click="toggle(row.key)">Changes</button>
      <button type="button" class="open" :disabled="!row.isReachable" @click="$emit('open', row)">Open</button>
      <TaskChanges v-if="shown.has(row.key)" :address="row.address" :created-at-milliseconds="row.createdAtMilliseconds" :ask="ask" />
    </li>
  </ul>
</template>
