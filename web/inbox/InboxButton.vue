<script setup lang="ts">
import Icon from "../Icon.vue";
import { inboxName, inboxNumber } from "./waits.ts";

defineProps<{ readonly waits: number; readonly ended: number; readonly isOpen: boolean }>();
const emit = defineEmits<{ open: [] }>();
</script>

<template>
  <button type="button" class="round inboxButton" :aria-pressed="isOpen" :aria-label="inboxName(waits, ended)" :title="inboxName(waits, ended)" @click="emit('open')">
    <Icon name="inbox" /><span v-if="waits" class="waitingNumber">{{ inboxNumber(waits) }}</span><span v-else-if="ended" class="newDot" />
  </button>
</template>
