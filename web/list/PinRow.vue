<script setup lang="ts">
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { usePin } from "./usePin.ts";

const { bot, bots, project, ask } = defineProps<{ readonly bot: BotView; readonly bots: readonly BotView[]; readonly project: string | null; readonly isConnected: boolean; readonly ask: Ask }>();

const { pin, problem, isSending, press } = usePin(ask, () => bot, () => bots, () => project);
</script>

<template>
  <div class="pinRow">
    <button type="button" class="small" :disabled="!isConnected || pin.isFull" :aria-disabled="isSending || undefined" @click="press">{{ pin.text }}</button>
    <p v-if="problem" :class="pin.isFull ? 'details' : 'problem'" :role="pin.isFull ? undefined : 'alert'">{{ problem }}</p>
  </div>
</template>
