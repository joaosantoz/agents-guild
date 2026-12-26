<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { BotQueue } from "../../contract/queue.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { useTeamActions } from "../team/actions.ts";
import { boxText, emptyText, hiddenText } from "../team/queue-text.ts";
import { goOnAfterFailures, sayBoxIsEmpty } from "../team/requests.ts";
import type { CardLabel } from "../../contract/board.ts";
import { type Other, waitingOf } from "./between.ts";
import BetweenSign from "./BetweenSign.vue";
import { onlyWaits, signText } from "./signs.ts";
import type { Waiting } from "./waiting.ts";
import WaitingOne from "./WaitingOne.vue";

const { queue, waiting, openWaits, bot, ask } = defineProps<{ readonly found: number | null; readonly openWaits: Set<number>; readonly bots: ReadonlySet<number>; readonly prefixes: readonly string[]; readonly labels: ReadonlyMap<string, CardLabel>; readonly queue: BotQueue; readonly waiting: readonly Waiting[]; readonly bot: BotView; readonly now: number; readonly isConnected: boolean; readonly isPaused: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ openCard: [label: CardLabel]; openOther: [other: Other] }>();

const { isSending, refusalOf, send: sendTo } = useTeamActions();
const key = computed(() => `queue ${bot.id}`);
const send = (request: Parameters<typeof sendTo>[1]) => sendTo(key.value, request);
// What only waits its turn is one sign. What has a button for the user, besides the one that cancels it, stays open.
const isQuiet = ({ delivery, text }: Waiting) => onlyWaits(delivery) && waitingOf(delivery, text) !== null;
const quiet = computed(() => waiting.filter(isQuiet));
const isOpen = ref(false);
watch([quiet, isOpen], () => quiet.value.forEach(({ delivery }) => (isOpen.value ? openWaits.add(delivery.id) : openWaits.delete(delivery.id))));
watch(() => quiet.value.length, (count) => count || (isOpen.value = false));
const others = computed(() => waiting.filter((one) => !isQuiet(one)));
const sign = computed(() => ({ ...signText(quiet.value.flatMap(({ delivery, text }) => waitingOf(delivery, text) ?? [])), wait: quiet.value.some(({ hasArrived }) => !hasArrived) ? "Waiting" : null }));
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
  <BetweenSign v-if="quiet.length" :text="sign" v-model:is-open="isOpen" :opens="quiet.some(({ delivery }) => delivery.id === found)">
    <ul class="waitingList ofSign" :aria-label="`Messages of bots to ${bot.name}`">
      <WaitingOne v-for="one in quiet" :key="one.delivery.id" :waiting="one" :is-alone="quiet.length === 1" :bot="bot" :bots="bots" :found="found" :prefixes="prefixes" :labels="labels" :now="now" :is-connected="isConnected" :is-paused="isPaused" :ask="ask" @open-card="(label) => emit('openCard', label)" @open-other="(other) => emit('openOther', other)" />
    </ul>
  </BetweenSign>
  <ul v-if="others.length" class="waitingList" :aria-label="`Messages to ${bot.name}`">
    <WaitingOne v-for="one in others" :key="one.delivery.id" :waiting="one" :bot="bot" :bots="bots" :found="found" :prefixes="prefixes" :labels="labels" :now="now" :is-connected="isConnected" :is-paused="isPaused" :ask="ask" @open-card="(label) => emit('openCard', label)" @open-other="(other) => emit('openOther', other)" />
  </ul>
  <p v-if="hidden" class="details atRight">{{ hidden }}</p>
</template>
