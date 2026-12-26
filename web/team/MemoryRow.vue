<script setup lang="ts">
import { onMounted, shallowRef } from "vue";
import type { BotMemoryAnswer } from "../../contract/bot-memory.ts";
import type { Ask } from "../connection.ts";
import { memoryOfBot, memoryText } from "./memory.ts";

const { bot, ask } = defineProps<{ readonly bot: number; readonly ask: Ask }>();

const memory = shallowRef<BotMemoryAnswer | null>(null);
onMounted(async () => (memory.value = await memoryOfBot(ask, bot)));
</script>

<template>
  <div v-if="memory"><dt>Memory</dt><dd>{{ memoryText(memory) }}</dd></div>
</template>
