<script setup lang="ts">
import { computed, shallowRef, watch } from "vue";
import type { AgentRow } from "../agents/rows.ts";
import type { BotQueue } from "../../contract/queue.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import LimitActions from "../limits/LimitActions.vue";
import { holdOf, limitedMessage } from "../limits/text.ts";
import { lastChoice } from "../last-choice.ts";
import { useTeamActions } from "../team/actions.ts";
import { boxText, deliveryText, emptyText, heldDelivery, heldPairOf, heldText, hiddenText } from "../team/queue-text.ts";
import { changeTry, goOnAfterFailures, releasePair, sayBoxIsEmpty } from "../team/requests.ts";
import type { CardLabel } from "../../contract/board.ts";
import MessageImages from "../images/MessageImages.vue";
import { type Other, waitingOf } from "./between.ts";
import BetweenMessage from "./BetweenMessage.vue";
import type { Waiting } from "./waiting.ts";

const { queue, terminal, waiting, found, bot, now, isPaused, ask } = defineProps<{ readonly found: number | null; readonly bots: ReadonlySet<number>; readonly prefixes: readonly string[]; readonly labels: ReadonlyMap<string, CardLabel>; readonly queue: BotQueue; readonly terminal: AgentRow | null; readonly waiting: readonly Waiting[]; readonly bot: BotView; readonly now: number; readonly isConnected: boolean; readonly isPaused: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ openCard: [label: CardLabel]; openOther: [other: Other]; openTerminal: [row: AgentRow]; reveal: [] }>();

const { question, isSending, refusalOf, send: sendTo, show } = useTeamActions();
const key = computed(() => `queue ${bot.id}`);
const send = (request: Parameters<typeof sendTo>[1]) => sendTo(key.value, request);
const hold = computed(() => holdOf(isPaused, bot));
const lines = computed(() => waiting.map((one) => ({ ...one, between: waitingOf(one.delivery, one.text), limited: limitedMessage(one.delivery, bot.name, now, hold.value), shown: deliveryText(one.delivery, now), pair: heldPairOf(one.delivery) })));
const hidden = computed(() => hiddenText(queue));
const boxKey = computed(() => `box ${bot.id}`);
// The notice is said once, under the first message that the box holds.
const held = computed(() => (queue.box ? (heldDelivery(lines.value.filter(({ limited }) => !limited).map(({ delivery }) => delivery))?.id ?? null) : null));
const heldTexts = computed(() => (queue.box && held.value !== null ? heldText(queue.box.because, bot.name) : null));
function emptyBox(): void {
  const { box } = queue;
  if (box) void sendTo(boxKey.value, () => sayBoxIsEmpty(ask, bot.id, box));
}

// After "Send again", the new message can be out of the screen. The old one leaves the queue only if it was sent again.
const resent = shallowRef<{ readonly delivery: number; readonly isLast: () => boolean } | null>(null);
watch(question, (_, before) => {
  if (before?.kind === "sendAgain" && before.bot.id === bot.id) resent.value = { delivery: before.delivery.id, isLast: lastChoice.hold() };
});
watch(
  () => resent.value !== null && held.value !== null && !queue.deliveries.some(({ id }) => id === resent.value?.delivery),
  (isShown) => {
    if (!isShown) return;
    const isLast = resent.value?.isLast();
    resent.value = null;
    if (isLast) emit("reveal");
  },
  { flush: "post" },
);
</script>

<template>
  <p class="hidden" role="status">{{ heldTexts?.first }}</p>
  <div v-if="queue.box && !heldTexts" class="needs">
    <p>{{ boxText(queue.box.because) }} {{ emptyText(queue.box.address) }}</p>
    <button type="button" class="small" :disabled="isSending" :aria-label="`The box of ${bot.name} is empty`" @click="emptyBox">The box is empty</button>
    <p v-if="refusalOf(boxKey)" class="problem" role="alert">{{ refusalOf(boxKey)?.message }}</p>
  </div>
  <div v-if="queue.stoppedByFailures" class="needs">
    <p>The last two turns of this bot failed, so the messages of other bots wait.</p>
    <button type="button" class="small" :disabled="isSending" :aria-label="`Go on with ${bot.name}`" @click="send(() => goOnAfterFailures(ask, bot.id, queue.stoppedByFailures!.lastFailureAtMilliseconds))">Go on</button>
  </div>
  <p v-if="refusalOf(key)" class="problem" role="alert">{{ refusalOf(key)?.message }}</p>
  <ul v-if="lines.length" class="waitingList" :aria-label="`Messages to ${bot.name}`">
    <li v-for="{ delivery, text, hasArrived, between, limited, shown, pair } in lines" :key="delivery.id" class="waitingOne" :class="{ isBetween: between, isHeld: delivery.id === held, found: !between && delivery.id === found, hasArrived: hasArrived || (limited && delivery.state !== 'waiting') }">
      <BetweenMessage v-if="between" :entry="between" :bot="bot.id" :bots="bots" :is-found="delivery.id === found" :can-reply="false" :prefixes="prefixes" :labels="labels" @open-card="(label) => emit('openCard', label)" @open-other="(other) => emit('openOther', other)" />
      <template v-else>
        <MessageImages v-if="delivery.images?.length" :images="delivery.images" :at-milliseconds="delivery.createdAtMilliseconds" :whose="delivery.roomName === null ? bot.name : null" />
        <p v-if="text || !delivery.images?.length" class="bubble text">{{ text }}</p>
      </template>
      <template v-if="limited">
        <div class="details" role="status">
          <p><strong>{{ limited.state }}</strong></p>
          <p v-if="limited.note">{{ limited.note }}</p>
        </div>
        <LimitActions is-small :delivery="delivery" :bot="bot" :is-connected="isConnected" :is-paused="isPaused" :ask="ask" />
      </template>
      <div v-else-if="heldTexts && delivery.id === held" class="needs">
        <p class="first">{{ heldTexts.first }}</p>
        <p>{{ heldTexts.next }}</p>
        <p class="details">{{ heldTexts.care }}</p>
        <p v-if="refusalOf(boxKey)" class="problem" role="alert">{{ refusalOf(boxKey)?.message }}</p>
        <div class="actions">
          <button v-if="terminal" type="button" class="small" :aria-label="`Open the terminal of ${bot.name} to look at its box`" @click="emit('openTerminal', terminal)">Open terminal</button>
          <button type="button" class="small" :disabled="isSending" :aria-label="`The box of ${bot.name} is empty`" @click="emptyBox">The box is empty</button>
          <button v-if="delivery.waysOut.includes('cancel')" type="button" class="small" :aria-label="`Cancel the message ${delivery.message} to ${bot.name}`" @click="show({ kind: 'cancel', bot, delivery })">Cancel…</button>
        </div>
      </div>
      <template v-else-if="!hasArrived">
        <p class="details"><template v-if="!between && (delivery.author.kind !== 'user' || delivery.roomName !== null)">{{ shown.author }} · </template><span :class="shown.tone">{{ shown.state }}</span><template v-for="note in shown.notes" :key="note">. {{ note.replace(/\.$/, "") }}</template>.</p>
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
