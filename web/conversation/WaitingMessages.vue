<script setup lang="ts">
import { computed } from "vue";
import type { BotQueue } from "../../contract/queue.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import LimitActions from "../limits/LimitActions.vue";
import { holdOf, limitedMessage } from "../limits/text.ts";
import { useTeamActions } from "../team/actions.ts";
import { boxText, deliveryText, emptyText, heldPairOf, hiddenText } from "../team/queue-text.ts";
import { changeTry, goOnAfterFailures, releasePair, sayBoxIsEmpty } from "../team/requests.ts";
import type { Waiting } from "./waiting.ts";

const { queue, waiting, bot, now, isPaused, ask } = defineProps<{ readonly queue: BotQueue; readonly waiting: readonly Waiting[]; readonly bot: BotView; readonly now: number; readonly isConnected: boolean; readonly isPaused: boolean; readonly ask: Ask }>();

const { isSending, refusalOf, send: sendTo, show } = useTeamActions();
const key = computed(() => `queue ${bot.id}`);
const send = (request: Parameters<typeof sendTo>[1]) => sendTo(key.value, request);
const hold = computed(() => holdOf(isPaused, bot));
const lines = computed(() => waiting.map((one) => ({ ...one, limited: limitedMessage(one.delivery, bot.name, now, hold.value), shown: deliveryText(one.delivery, now), pair: heldPairOf(one.delivery) })));
const hidden = computed(() => hiddenText(queue));
</script>

<template>
  <div v-if="queue.box" class="needs">
    <p>{{ boxText(queue.box.because) }} {{ emptyText(queue.box.address) }}</p>
    <button type="button" class="small" :disabled="isSending" :aria-label="`The box of ${bot.name} is empty`" @click="send(() => sayBoxIsEmpty(ask, bot.id, queue.box!))">The box is empty</button>
  </div>
  <div v-if="queue.stoppedByFailures" class="needs">
    <p>The last two turns of this bot failed, so the messages of other bots wait.</p>
    <button type="button" class="small" :disabled="isSending" :aria-label="`Go on with ${bot.name}`" @click="send(() => goOnAfterFailures(ask, bot.id, queue.stoppedByFailures!.lastFailureAtMilliseconds))">Go on</button>
  </div>
  <p v-if="refusalOf(key)" class="problem" role="alert">{{ refusalOf(key)?.message }}</p>
  <ul v-if="lines.length" class="waitingList" :aria-label="`Messages to ${bot.name}`">
    <li v-for="{ delivery, text, hasArrived, limited, shown, pair } in lines" :key="delivery.id" class="waitingOne" :class="{ hasArrived: hasArrived || (limited && delivery.state !== 'waiting') }">
      <p class="bubble text">{{ text }}</p>
      <template v-if="limited">
        <div class="details" role="status">
          <p><strong>{{ limited.state }}</strong></p>
          <p v-if="limited.note">{{ limited.note }}</p>
        </div>
        <LimitActions is-small :delivery="delivery" :bot="bot" :is-connected="isConnected" :is-paused="isPaused" :ask="ask" />
      </template>
      <template v-else-if="!hasArrived">
        <p class="details"><template v-if="delivery.author.kind !== 'user' || delivery.roomName !== null">{{ shown.author }} · </template><span :class="shown.tone">{{ shown.state }}</span><template v-for="note in shown.notes" :key="note">. {{ note.replace(/\.$/, "") }}</template>.</p>
        <div class="actions">
          <button v-if="pair" type="button" class="small" :disabled="isSending" :aria-label="`Release ${bot.name} and the author of the message ${delivery.message}`" @click="send(() => releasePair(ask, bot.id, pair))">Release</button>
          <button v-if="delivery.waysOut.includes('tryNow')" type="button" class="small" :disabled="isSending" :aria-label="`Try the message ${delivery.message} to ${bot.name} now`" @click="send(() => changeTry(ask, delivery.id, 'try-now'))">Try now</button>
          <button v-if="delivery.waysOut.includes('giveUp')" type="button" class="small" :aria-label="`Give up the message ${delivery.message} to ${bot.name}`" @click="show({ kind: 'giveUp', bot, delivery })">Give up…</button>
          <button v-if="delivery.waysOut.includes('sendAgain')" type="button" class="small" :aria-label="`Send the message ${delivery.message} to ${bot.name} again`" @click="show({ kind: 'sendAgain', bot, delivery })">Send again…</button>
          <button v-if="delivery.waysOut.includes('cancel')" type="button" class="small" :aria-label="`Cancel the message ${delivery.message} to ${bot.name}`" @click="show({ kind: 'cancel', bot, delivery })">Cancel…</button>
        </div>
      </template>
    </li>
  </ul>
  <p v-if="hidden" class="details atRight">{{ hidden }}</p>
</template>
