<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from "vue";
import type { BotOrdersAnswer, BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { orderLines, stoppedByOf } from "./bot-orders.ts";
import { ordersOf } from "./requests.ts";
import OrderReason from "./OrderReason.vue";

const { bot, isConnected, now, ask } = defineProps<{ readonly bot: BotView; readonly isConnected: boolean; readonly now: number; readonly ask: Ask }>();

const known = shallowRef<BotOrdersAnswer | null>(null);
const hasFailed = ref(false);
const lines = computed(() => orderLines(known.value?.orders ?? [], now));

let readings = 0;
async function read(): Promise<void> {
  const reading = (readings += 1);
  const answer = await ordersOf(ask, bot.id);
  if (reading !== readings) return;
  known.value = answer ?? known.value;
  hasFailed.value = answer === null;
}

onMounted(read);
// Another bot can turn this one on or off while the profile is open.
watch(() => [bot.state.kind, stoppedByOf(bot)?.order, isConnected] as const, () => { if (isConnected) void read(); });
</script>

<template>
  <template v-if="lines.length || hasFailed">
    <h3 id="orders-of-bots">Turned on and off by bots</h3>
    <p v-if="hasFailed" class="part" role="alert">The history couldn't be read. <button type="button" class="link" :disabled="!isConnected" @click="read">Try again</button></p>
    <ul v-else class="part orders" aria-labelledby="orders-of-bots">
      <li v-for="{ id, text, time, reason } in lines" :key="id">
        <p class="order"><span>{{ text }}</span><span class="time">{{ time }}</span></p>
        <OrderReason v-if="reason" :text="reason" />
      </li>
    </ul>
  </template>
</template>
