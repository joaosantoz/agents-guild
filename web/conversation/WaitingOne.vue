<script setup lang="ts">
import { computed, ref, watch } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import type { BotView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import MentionText from "../board/MentionText.vue";
import type { Ask } from "../connection.ts";
import MessageImages from "../images/MessageImages.vue";
import LimitActions from "../limits/LimitActions.vue";
import { holdOf, limitedMessage } from "../limits/text.ts";
import { useTeamActions } from "../team/actions.ts";
import { isArchived } from "../team/archive.ts";
import { deliveryText, heldPairOf, type HeldText } from "../team/queue-text.ts";
import { reminderSign } from "../reminders/text.ts";
import { changeTry, releasePair } from "../team/requests.ts";
import { type Other, waitingOf } from "./between.ts";
import BetweenMessage from "./BetweenMessage.vue";
import BetweenSign from "./BetweenSign.vue";
import { hourText } from "../list/time.ts";
import { cardSign } from "./of-card.ts";
import { closedText, duringWorkText, isWithAgent } from "./during-work.ts";
import { onlyWaits } from "./signs.ts";
import StartedCard from "./StartedCard.vue";
import type { Waiting } from "./waiting.ts";

const { sendsDuringWork = false, hasClosedWay = false, waiting, isAlone = false, held = null, terminal = null, boxRefusal = null, found, prefix, bot, now, isPaused, ask } = defineProps<{ readonly sendsDuringWork?: boolean; readonly hasClosedWay?: boolean; readonly waiting: Waiting; readonly isAlone?: boolean; readonly held?: HeldText | null; readonly terminal?: AgentRow | null; readonly boxRefusal?: string | null; readonly found: number | null; readonly bots: ReadonlySet<number>; readonly prefixes: readonly string[]; readonly prefix: string; readonly labels: ReadonlyMap<string, CardLabel>; readonly bot: BotView; readonly now: number; readonly isConnected: boolean; readonly isPaused: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ openCard: [card: Pick<CardLabel, "project" | "number">]; openOther: [other: Other]; openTerminal: [row: AgentRow]; emptyBox: []; toggleSign: [isOpen: boolean] }>();

const { isSending, send: sendTo, show } = useTeamActions();
const send = (request: Parameters<typeof sendTo>[1]) => sendTo(`queue ${bot.id}`, request);
const delivery = computed(() => waiting.delivery);
const between = computed(() => waitingOf(waiting.delivery, waiting.text));
const limited = computed(() => limitedMessage(waiting.delivery, bot.name, now, holdOf(isPaused, bot)));
const shown = computed(() => {
  const text = deliveryText(waiting.delivery, now);
  if (isArchived(bot)) return { ...text, state: "Waits for its return", notes: [] };
  const during = duringWorkText(waiting.delivery, bot, sendsDuringWork);
  return during === null ? text : { ...text, notes: [during] };
});
const started = computed(() => (waiting.delivery.ofCard?.part === "card" ? waiting.delivery.ofCard : null));
const sign = computed(() => {
  const { reminder, ofCard, createdAtMilliseconds } = waiting.delivery;
  const state = waiting.hasArrived ? "arrived" : waiting.delivery.state;
  if (started.value) return null;
  if (ofCard) return cardSign(ofCard, prefix, state);
  return reminder ? reminderSign(reminder, bot.name, state, createdAtMilliseconds, now) : null;
});
const isSignOpen = ref(false);
watch(isSignOpen, (isOpen) => emit("toggleSign", isOpen));
// What only waits its turn or a limit is closed. What asks for the user has its buttons on the page.
const isClosed = computed(() => sign.value !== null && !isSignOpen.value && held === null && (limited.value !== null || onlyWaits(delivery.value)));
const pair = computed(() => heldPairOf(waiting.delivery));
</script>

<template>
  <li class="waitingOne" :class="{ isBetween: between || sign, isReminder: sign, isStarted: started, ofBot: started?.startedBy.kind === 'bot', isHeld: held, found: !between && delivery.id === found, hasArrived: waiting.hasArrived || (limited && delivery.state !== 'waiting') }">
    <BetweenMessage v-if="between" :entry="between" :bot="bot.id" :bots="bots" :is-alone="isAlone" :is-found="delivery.id === found" :can-reply="false" :prefixes="prefixes" :labels="labels" @open-card="(label) => emit('openCard', label)" @open-other="(other) => emit('openOther', other)" />
    <BetweenSign v-else-if="sign" v-model:is-open="isSignOpen" :text="sign" :labels="labels" :opens="delivery.id === found" @open-card="(label) => emit('openCard', label)">
      <p v-if="delivery.ofCard" class="between text"><MentionText :text="waiting.text" :prefixes="prefixes" :labels="labels" @open="(label) => emit('openCard', label)" /></p>
      <p v-else class="between text">{{ delivery.reminder?.text }}</p>
    </BetweenSign>
    <StartedCard v-else-if="started" v-model:is-open="isSignOpen" :card="started" :prefix="prefix" :time="hourText(delivery.createdAtMilliseconds)" :text="waiting.text" :opens="delivery.id === found" @open-card="(card) => emit('openCard', card)" />
    <template v-else>
      <MessageImages v-if="delivery.images?.length || delivery.files?.length" :images="delivery.images" :files="delivery.files" :at-milliseconds="delivery.createdAtMilliseconds" :whose="delivery.roomName === null ? bot.name : null" />
      <p v-if="waiting.text || !(delivery.images?.length || delivery.files?.length)" class="bubble text">{{ waiting.text }}</p>
    </template>
    <template v-if="isClosed" />
    <template v-else-if="limited">
      <div class="details" role="status">
        <p><strong>{{ limited.state }}</strong></p>
        <p v-if="limited.note">{{ limited.note }}</p>
      </div>
      <LimitActions is-small :delivery="delivery" :bot="bot" :is-connected="isConnected" :is-paused="isPaused" :ask="ask" />
    </template>
    <div v-else-if="held" class="needs">
      <p class="first">{{ held.first }}</p>
      <p>{{ held.next }}</p>
      <p class="details">{{ held.care }}</p>
      <p v-if="boxRefusal" class="problem" role="alert">{{ boxRefusal }}</p>
      <div class="actions">
        <button v-if="terminal" type="button" class="small" :aria-label="`Open the terminal of ${bot.name} to look at its box`" @click="emit('openTerminal', terminal)">Open terminal</button>
        <button type="button" class="small" :disabled="isSending" :aria-label="`The box of ${bot.name} is empty`" @click="emit('emptyBox')">The box is empty</button>
        <button v-if="delivery.waysOut.includes('cancel')" type="button" class="small" :aria-label="`Cancel the message ${delivery.message} to ${bot.name}`" @click="show({ kind: 'cancel', bot, delivery })">Cancel…</button>
      </div>
    </div>
    <template v-else-if="!waiting.hasArrived">
      <p class="details"><template v-if="!between && (delivery.author.kind !== 'user' || delivery.roomName !== null)">{{ shown.author }} · </template><span :class="shown.tone">{{ shown.state }}</span><template v-for="note in shown.notes" :key="note">. {{ note.replace(/\.$/, "") }}</template>.</p>
      <p v-if="hasClosedWay" class="details wayClosed">{{ closedText(bot.name) }}</p>
      <div v-if="!isWithAgent(delivery)" class="actions">
        <button v-if="pair" type="button" class="small" :disabled="isSending" :aria-label="`Release ${bot.name} and the author of the message ${delivery.message}`" @click="send(() => releasePair(ask, bot.id, pair!))">Release</button>
        <button v-if="delivery.waysOut.includes('tryNow')" type="button" class="small" :disabled="isSending" :aria-label="`Try the message ${delivery.message} to ${bot.name} now`" @click="send(() => changeTry(ask, delivery.id, 'try-now'))">Try now</button>
        <button v-if="delivery.waysOut.includes('giveUp')" type="button" class="small" :aria-label="`Give up the message ${delivery.message} to ${bot.name}`" @click="show({ kind: 'giveUp', bot, delivery })">Give up…</button>
        <button v-if="delivery.waysOut.includes('sendAgain')" type="button" class="small" :aria-label="`Send the message ${delivery.message} to ${bot.name} again`" @click="show({ kind: 'sendAgain', bot, delivery })">Send again…</button>
        <button v-if="delivery.waysOut.includes('cancel')" type="button" class="small" :aria-label="`Cancel the message ${delivery.message} to ${bot.name}`" @click="show({ kind: 'cancel', bot, delivery })">Cancel…</button>
      </div>
    </template>
  </li>
</template>
