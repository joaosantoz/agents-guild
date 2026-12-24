<script setup lang="ts">
import { computed } from "vue";
import type { BotQueue, HeldBox, OpenDelivery, ReleasePairRequest, StoppedByFailures } from "../../contract/queue.ts";
import { boxText, deliveryText, emptyText, heldPairOf, hiddenText } from "./queue-text.ts";
import type { Refusal } from "./requests.ts";

const { queue, name, now } = defineProps<{ readonly queue: BotQueue; readonly name: string; readonly now: number; readonly refusal: Refusal | null; readonly isSending: boolean }>();
const emit = defineEmits<{ ask: [kind: "cancel" | "sendAgain" | "giveUp", delivery: OpenDelivery]; tryNow: [delivery: OpenDelivery]; emptyBox: [box: HeldBox]; goOn: [stop: StoppedByFailures]; release: [pair: ReleasePairRequest] }>();

const deliveries = computed(() => queue.deliveries.map((delivery) => ({ delivery, shown: deliveryText(delivery, now), pair: heldPairOf(delivery) })));
const hidden = computed(() => hiddenText(queue));
</script>

<template>
  <div class="queue">
    <div v-if="queue.box" class="held">
      <p>{{ boxText(queue.box.because) }} {{ emptyText(queue.box.address) }}</p>
      <button type="button" :disabled="isSending" :aria-label="`The box of ${name} is empty`" @click="emit('emptyBox', queue.box)">The box is empty</button>
    </div>
    <div v-if="queue.stoppedByFailures" class="held">
      <p>The last two turns of this bot failed, so the messages of other bots wait.</p>
      <button type="button" :disabled="isSending" :aria-label="`Go on with ${name}`" @click="emit('goOn', queue.stoppedByFailures)">Go on</button>
    </div>
    <p v-if="refusal" class="problem" role="alert">{{ refusal.message }}</p>
    <ul :aria-label="`Messages to ${name}`">
      <li v-for="{ delivery, shown, pair } in deliveries" :key="delivery.id" class="delivery">
        <div class="what">
          <p class="details">{{ shown.author }}</p>
          <p class="text">{{ shown.text }}</p>
          <p v-for="note in shown.notes" :key="note" class="details">{{ note }}</p>
        </div>
        <div class="state">
          <p class="situation" :class="shown.tone">{{ shown.state }}</p>
          <div class="actions">
            <button v-if="pair" type="button" :disabled="isSending" :aria-label="`Release ${name} and the author of the message ${delivery.message}`" @click="emit('release', pair)">Release</button>
            <button v-if="delivery.waysOut.includes('tryNow')" type="button" :disabled="isSending" :aria-label="`Try the message ${delivery.message} to ${name} now`" @click="emit('tryNow', delivery)">Try now</button>
            <button v-if="delivery.waysOut.includes('giveUp')" type="button" :aria-label="`Give up the message ${delivery.message} to ${name}`" @click="emit('ask', 'giveUp', delivery)">Give up…</button>
            <button v-if="delivery.waysOut.includes('sendAgain')" type="button" :aria-label="`Send the message ${delivery.message} to ${name} again`" @click="emit('ask', 'sendAgain', delivery)">Send again…</button>
            <button v-if="delivery.waysOut.includes('cancel')" type="button" :aria-label="`Cancel the message ${delivery.message} to ${name}`" @click="emit('ask', 'cancel', delivery)">Cancel…</button>
          </div>
        </div>
      </li>
    </ul>
    <p v-if="hidden" class="details">{{ hidden }}</p>
  </div>
</template>
