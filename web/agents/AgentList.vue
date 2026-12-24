<script setup lang="ts">
import type { AgentRow } from "./rows.ts";

defineProps<{ readonly rows: readonly AgentRow[] }>();
defineEmits<{ open: [row: AgentRow] }>();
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
      <button type="button" class="open" :disabled="!row.isReachable" @click="$emit('open', row)">Open</button>
    </li>
  </ul>
</template>
