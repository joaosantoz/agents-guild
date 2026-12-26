<script setup lang="ts">
import { computed } from "vue";
import { ignoreRepeat } from "../held-key.ts";
import { useArchiving } from "./archiving.ts";

const { bot, name } = defineProps<{ readonly bot: number; readonly name: string; readonly isConnected: boolean }>();

const { returning, comeBack } = useArchiving();
const isReturning = computed(() => returning.value.has(bot));
</script>

<template>
  <button type="button" class="small" :disabled="!isConnected" :aria-disabled="isReturning || undefined" :aria-label="isReturning ? `Bringing ${name} back` : `Bring ${name} back`" @keydown.enter="ignoreRepeat" @click="comeBack(bot)">{{ isReturning ? "Bringing back…" : "Bring back" }}</button>
</template>
