<script setup lang="ts">
import { computed } from "vue";
import type { BotQueue, HeldBox, OpenDelivery } from "../../contract/queue.ts";
import { boxText, deliveryText, hiddenText } from "./queue-text.ts";
import type { Refusal } from "./requests.ts";

const { queue, name, now } = defineProps<{ readonly queue: BotQueue; readonly name: string; readonly now: number; readonly refusal: Refusal | null; readonly isSending: boolean }>();
const emit = defineEmits<{ cancel: [delivery: OpenDelivery]; emptyBox: [box: HeldBox] }>();

const deliveries = computed(() => queue.deliveries.map((delivery) => ({ delivery, shown: deliveryText(delivery, now) })));
const hidden = computed(() => hiddenText(queue));
</script>

<template>
  <div class="queue">
    <div v-if="queue.box" class="held">
      <p>{{ boxText(queue.box.because) }} Look at the terminal {{ queue.box.address }}, and empty the box before you press this.</p>
      <button type="button" :disabled="isSending" :aria-label="`The box of ${name} is empty`" @click="emit('emptyBox', queue.box)">The box is empty</button>
    </div>
    <p v-if="refusal" class="problem" role="alert">{{ refusal.message }}</p>
    <ul :aria-label="`Messages to ${name}`">
      <li v-for="{ delivery, shown } in deliveries" :key="delivery.id" class="delivery">
        <div class="what">
          <p class="details">{{ shown.author }}</p>
          <p class="text">{{ shown.text }}</p>
          <p v-for="note in shown.notes" :key="note" class="details">{{ note }}</p>
        </div>
        <div class="state">
          <p class="situation" :class="shown.tone">{{ shown.state }}</p>
          <button v-if="delivery.waysOut.includes('cancel')" type="button" :aria-label="`Cancel the message ${delivery.message} to ${name}`" @click="emit('cancel', delivery)">Cancel…</button>
        </div>
      </li>
    </ul>
    <p v-if="hidden" class="details">{{ hidden }}</p>
  </div>
</template>
