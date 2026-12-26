<script setup lang="ts">
import { computed, ref, shallowRef, watch } from "vue";
import type { AgentRow } from "../agents/rows.ts";
import type { BotQueue } from "../../contract/queue.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { holdOf, limitedMessage } from "../limits/text.ts";
import { lastChoice } from "../last-choice.ts";
import { useTeamActions } from "../team/actions.ts";
import { boxNotice, heldDelivery, heldText, hiddenText } from "../team/queue-text.ts";
import { goOnAfterFailures, sayBoxIsEmpty } from "../team/requests.ts";
import type { CardLabel } from "../../contract/board.ts";
import { type Other, waitingOf } from "./between.ts";
import BetweenSign from "./BetweenSign.vue";
import { closedBy } from "./during-work.ts";
import { onlyWaits, signText } from "./signs.ts";
import type { Waiting } from "./waiting.ts";
import WaitingOne from "./WaitingOne.vue";

const { sendsDuringWork, queue, terminal, waiting, openWaits, bot, now, isPaused, ask } = defineProps<{ readonly sendsDuringWork: boolean; readonly found: number | null; readonly openWaits: Set<number>; readonly bots: ReadonlySet<number>; readonly prefixes: readonly string[]; readonly prefix: string; readonly labels: ReadonlyMap<string, CardLabel>; readonly queue: BotQueue; readonly terminal: AgentRow | null; readonly waiting: readonly Waiting[]; readonly bot: BotView; readonly now: number; readonly isConnected: boolean; readonly isPaused: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ openCard: [card: Pick<CardLabel, "project" | "number">]; openOther: [other: Other]; openTerminal: [row: AgentRow]; reveal: [] }>();

const { question, isSending, refusalOf, send: sendTo } = useTeamActions();
const key = computed(() => `queue ${bot.id}`);
const send = (request: Parameters<typeof sendTo>[1]) => sendTo(key.value, request);
const boxKey = computed(() => `box ${bot.id}`);
// The notice is said once, under the first message that the box holds.
const held = computed(() => (queue.box ? (heldDelivery(waiting.map(({ delivery }) => delivery).filter((delivery) => !limitedMessage(delivery, bot.name, now, holdOf(isPaused, bot))))?.id ?? null) : null));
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
// What only waits its turn is one sign. What has a button for the user, besides the one that cancels it, stays open.
const isQuiet = ({ delivery, text }: Waiting) => onlyWaits(delivery) && delivery.id !== held.value && waitingOf(delivery, text) !== null;
const quiet = computed(() => waiting.filter(isQuiet));
const isOpen = ref(false);
watch([quiet, isOpen], () => quiet.value.forEach(({ delivery }) => (isOpen.value ? openWaits.add(delivery.id) : openWaits.delete(delivery.id))));
watch(() => quiet.value.length, (count) => count || (isOpen.value = false));
const others = computed(() => waiting.filter((one) => !isQuiet(one)));
const sign = computed(() => ({ ...signText(quiet.value.flatMap(({ delivery, text }) => waitingOf(delivery, text) ?? [])), wait: quiet.value.some(({ hasArrived }) => !hasArrived) ? "Waiting" : null }));
const wayClosedBy = computed(() => closedBy(queue.deliveries, bot, sendsDuringWork));
const hidden = computed(() => hiddenText(queue));
</script>

<template>
  <p class="hidden" role="status">{{ heldTexts?.first }}</p>
  <div v-if="queue.box && !heldTexts" class="needs">
    <p>{{ boxNotice(queue.box.because, bot.name).first }}</p>
    <p class="details">{{ boxNotice(queue.box.because, bot.name).next }}</p>
    <p v-if="refusalOf(boxKey)" class="problem" role="alert">{{ refusalOf(boxKey)?.message }}</p>
    <div class="actions">
      <button v-if="terminal" type="button" class="small" :aria-label="`Open the terminal of ${bot.name} to look at its box`" @click="emit('openTerminal', terminal)">Open terminal</button>
      <button type="button" class="small" :disabled="isSending" :aria-label="`The box of ${bot.name} is empty`" @click="emptyBox">The box is empty</button>
    </div>
  </div>
  <div v-if="queue.stoppedByFailures" class="needs">
    <p>The last two turns of this bot failed, so the messages of other bots wait.</p>
    <button type="button" class="small" :disabled="isSending" :aria-label="`Go on with ${bot.name}`" @click="send(() => goOnAfterFailures(ask, bot.id, queue.stoppedByFailures!.lastFailureAtMilliseconds))">Go on</button>
  </div>
  <p v-if="refusalOf(key)" class="problem" role="alert">{{ refusalOf(key)?.message }}</p>
  <BetweenSign v-if="quiet.length" :text="sign" v-model:is-open="isOpen" :opens="quiet.some(({ delivery }) => delivery.id === found)">
    <ul class="waitingList ofSign" :aria-label="`Messages of bots to ${bot.name}`">
      <WaitingOne v-for="one in quiet" :key="one.delivery.id" :waiting="one" :is-alone="quiet.length === 1" :bot="bot" :bots="bots" :found="found" :prefixes="prefixes" :prefix="prefix" :labels="labels" :now="now" :is-connected="isConnected" :is-paused="isPaused" :ask="ask" @open-card="(label) => emit('openCard', label)" @open-other="(other) => emit('openOther', other)" />
    </ul>
  </BetweenSign>
  <ul v-if="others.length" class="waitingList" :aria-label="`Messages to ${bot.name}`">
    <WaitingOne v-for="one in others" :key="one.delivery.id" :sends-during-work="sendsDuringWork" :has-closed-way="one.delivery.id === wayClosedBy" :waiting="one" :held="one.delivery.id === held ? heldTexts : null" :terminal="terminal" :box-refusal="refusalOf(boxKey)?.message ?? null" :bot="bot" :bots="bots" :found="found" :prefixes="prefixes" :prefix="prefix" :labels="labels" :now="now" :is-connected="isConnected" :is-paused="isPaused" :ask="ask" @open-card="(label) => emit('openCard', label)" @open-other="(other) => emit('openOther', other)" @open-terminal="(row) => emit('openTerminal', row)" @empty-box="emptyBox" @toggle-sign="(isOne) => (isOne ? openWaits.add(one.delivery.id) : openWaits.delete(one.delivery.id))" />
  </ul>
  <p v-if="hidden" class="details atRight">{{ hidden }}</p>
</template>
