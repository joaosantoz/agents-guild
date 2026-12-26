<script setup lang="ts">
import { computed } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import { useTeamActions } from "../team/actions.ts";
import { offText } from "../permissions/text.ts";
import { offText as questionOffText } from "../questions/text.ts";
import { useFolderChanges } from "../team/folder/asked.ts";
import { saysMissing } from "../team/folder/text.ts";
import { stoppedByOf, turnedOffText } from "../team/bot-orders.ts";
import { botText, isProblem, startQuestionText } from "../team/text.ts";

// While the user has to choose a conversation, the choice turns the bot on and says what the server refused to it.
const { bot, rows, areAgentsLive, isConnected, now, isChoosing } = defineProps<{ readonly bot: BotView; readonly rows: readonly AgentRow[]; readonly areAgentsLive: boolean; readonly aboutLimit: string | null; readonly isConnected: boolean; readonly now: number; readonly isChoosing?: boolean }>();
const emit = defineEmits<{ openTerminal: [row: AgentRow]; turnOn: []; keepOff: [order: number] }>();

const { refusalOf, isSending } = useTeamActions();
const folderChanges = useFolderChanges();
const rowAt = (address: string | null) => rows.find((row) => row.address === address) ?? null;
const own = computed(() => rowAt(bot.address));
const shown = computed(() => botText(bot, areAgentsLive ? own.value : null));
const refusal = computed(() => {
  const ofBot = refusalOf(`bot ${bot.id}`);
  if (isChoosing) return ofBot?.isOfKeepOff ? ofBot : null;
  return ofBot ?? refusalOf(`old terminal ${bot.id}`);
});
const isQuestion = computed(() => refusal.value === null && !isProblem(shown.value));
const atStart = computed(() => startQuestionText(bot.state));
const offTextNow = () => (own.value?.asks === "question" ? questionOffText(bot.questions) : offText(bot.permissions, bot.agent));
const question = computed(() => atStart.value ?? (own.value?.situation === "needsYou" ? own.value.message : null));
const off = computed(() => (atStart.value === null && (bot.state.kind === "asking" || own.value?.situation === "needsYou") ? offTextNow() : null));
const isWithoutFolder = computed(() => saysMissing(bot, refusal.value));
const stoppedBy = computed(() => stoppedByOf(bot));
const reason = computed(() => refusal.value?.message ?? shown.value.reason);
const otherAddress = computed(() => refusal.value?.address ?? shown.value.address);
const terminal = computed(() => (otherAddress.value === null ? own.value : rowAt(otherAddress.value)));
</script>

<template>
  <div v-if="isQuestion && !bot.permissions.open && (aboutLimit || !bot.questions.open)" class="needs" :class="{ asks: !aboutLimit }">
    <p v-if="aboutLimit" class="question">{{ aboutLimit }}</p>
    <template v-else>
      <p class="question">{{ question ?? `${bot.name} has a question open.` }}</p>
      <p class="details">Answer in its terminal.</p>
      <p v-if="off" class="details">{{ off }}</p>
    </template>
    <button v-if="own" type="button" class="small toTerminal" @click="emit('openTerminal', own)">Open the terminal</button>
  </div>
  <div v-else-if="stoppedBy" class="needs stoppedBy" role="status">
    <p class="who">{{ turnedOffText(bot.name, stoppedBy, now) }}</p>
    <p class="why">{{ stoppedBy.reason }}</p>
    <p v-if="refusal" class="problem" role="alert">{{ refusal.message }}<template v-if="isWithoutFolder">{{ " " }}<button type="button" class="link" @click="folderChanges.ask(bot.id, true)">Change folder…</button></template></p>
    <div class="actions">
      <button v-if="!isChoosing" type="button" class="small" :disabled="isSending || !isConnected" :aria-label="`Turn on ${bot.name}`" @click="emit('turnOn')">Turn on</button>
      <button type="button" class="small" :disabled="isSending || !isConnected" :aria-label="`Keep ${bot.name} off`" @click="emit('keepOff', stoppedBy.order)">Keep it off</button>
    </div>
  </div>
  <div v-else-if="reason && !isQuestion" class="needs" role="alert">
    <p class="problem">{{ reason }}<template v-if="isWithoutFolder">{{ " " }}<button type="button" class="link" @click="folderChanges.ask(bot.id, true)">Change folder…</button></template></p>
    <button v-if="terminal" type="button" class="small toTerminal" @click="emit('openTerminal', terminal)">{{ otherAddress === null ? "Open the terminal" : `Open ${terminal.title}` }}</button>
    <p v-else-if="otherAddress" class="details">It is in the terminal {{ otherAddress }}.</p>
  </div>
</template>
