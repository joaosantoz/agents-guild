<script setup lang="ts">
import { computed } from "vue";
import type { OpenDelivery } from "../../contract/queue.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { useTeamActions } from "../team/actions.ts";
import { changeTry } from "../team/requests.ts";
import { continueProblem } from "./text.ts";

const { delivery, bot, isConnected, isPaused, ask } = defineProps<{ readonly delivery: OpenDelivery; readonly bot: BotView; readonly isConnected: boolean; readonly isPaused: boolean; readonly isSmall?: boolean; readonly ask: Ask }>();

const { isSending, refusalOf, send, show } = useTeamActions();
const key = computed(() => `limit ${delivery.id}`);
const isTrying = computed(() => delivery.limit?.moment === "trying");
const isLocked = computed(() => !isConnected || isSending.value || isTrying.value);
const canContinue = computed(() => !isPaused && bot.state.kind !== "off" && (isTrying.value || delivery.waysOut.includes("tryNow")));
const wayToCancel = computed(() => (delivery.state === "waiting" ? "cancel" : "giveUp"));
const canCancel = computed(() => isTrying.value || delivery.waysOut.includes(wayToCancel.value));
const problem = computed(() => continueProblem(refusalOf(key.value)));
</script>

<template>
  <div v-if="canContinue || canCancel || $slots.default" class="actions">
    <button v-if="canContinue" type="button" :class="{ small: isSmall }" :disabled="isLocked" :aria-label="`Continue now with ${bot.name}`" @click="send(key, () => changeTry(ask, delivery.id, 'try-now'))">Continue now</button>
    <button v-if="canCancel" type="button" :class="{ small: isSmall }" :disabled="isLocked" :aria-label="`Cancel the message ${delivery.message} to ${bot.name}`" @click="show({ kind: wayToCancel, bot, delivery })">Cancel…</button>
    <slot />
  </div>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
</template>
