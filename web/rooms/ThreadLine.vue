<script setup lang="ts">
import type { ThreadLink } from "./threads.ts";

defineProps<{ readonly link: ThreadLink; readonly message: number }>();
const emit = defineEmits<{ open: [] }>();
</script>

<template>
  <p class="threadLine">
    <button type="button" class="link" :data-thread="message" :aria-label="link.label" @click="emit('open')">{{ link.text }}</button>
    <strong v-if="link.isNew">new</strong>
    <span v-if="link.state" :class="[link.state.kind, { pill: link.state.kind === 'asks' }]">{{ link.state.text }}</span>
  </p>
</template>
