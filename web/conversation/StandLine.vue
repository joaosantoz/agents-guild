<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { Face } from "../bots/motion.ts";
import type { Ask } from "../connection.ts";
import type { Mark } from "../list/bot-row.ts";
import BotPicture from "../list/BotPicture.vue";
import { useWorkLight } from "../list/useWorkLight.ts";
import WorkLight from "../list/WorkLight.vue";
import { useTeamActions } from "../team/actions.ts";
import { stopTurn } from "../team/requests.ts";
import type { Stand } from "./stand.ts";
import { createStop, type LastStop, noteText, stoppedText } from "./stop.ts";
import StopButton from "./StopButton.vue";

const { bot, stand, face, ask, isConnected, lastStop } = defineProps<{ readonly bot: BotView; readonly stand: Stand; readonly mark: Mark | null; readonly face: Face; readonly again: "Choose another" | "Keep this one" | null; readonly isWhole: boolean; readonly ask: Ask; readonly isConnected: boolean; readonly hasTerminal: boolean; readonly lastStop: LastStop | null }>();
const emit = defineEmits<{ turnOn: []; showWork: []; showReminders: []; again: []; openTerminal: []; toField: [] }>();

const { isSending } = useTeamActions();
const light = useWorkLight(() => bot.id, () => face, "stand");

const shortestTurn = 1000;
const after = (milliseconds: number, run: () => void) => {
  const timer = setTimeout(run, milliseconds);
  return () => clearTimeout(timer);
};
const stop = createStop({ request: (turn) => stopTurn(ask, bot.id, turn), after, cell: shallowRef });
const turn = computed(() => (bot.turn.kind === "running" ? (bot.turn.stop ?? null) : null));
// The turn that has its button. A short one ends before that, so the button doesn't blink.
const shownTurn = ref(turn.value);
watch(turn, (next, _, onCleanup) => {
  if (next !== null && next !== shownTurn.value) onCleanup(after(shortestTurn, () => (shownTurn.value = next)));
});
watch([turn, () => bot.state.kind] as const, ([next, state]) => stop.follow({ stop: next, state }), { immediate: true });
onUnmounted(stop.end);

const attempt = computed(() => stop.attempt.value);
const isStopping = computed(() => attempt.value !== null && attempt.value.kind !== "note" && attempt.value.turn === turn.value);
const note = computed(() => (attempt.value?.kind === "note" ? attempt.value.note : null));
const isCalm = computed(() => note.value?.kind === "ended" || note.value?.kind === "anotherTurn");
// The entry of the Stop before this one, so that only a new one is said.
const asked = shallowRef<{ readonly turn: string; readonly before: string | null } | null>(null);
const isSaid = computed(() => asked.value !== null && turn.value === null && lastStop !== null && lastStop.entry !== asked.value.before);
// After a Stop the box can have text, and the notice about it is in the conversation. Here the bot is only stopped.
const shown = computed(() => {
  if (isStopping.value) return { ...stand, text: "Stopping", time: null, isWork: false, back: null };
  return lastStop?.isLast && bot.turn.kind === "none" && stand.isProblem ? { ...stand, text: "Stopped", time: null } : stand;
});

function press(pressed: string): void {
  asked.value = { turn: pressed, before: lastStop?.entry ?? null };
  void stop.press(pressed);
}
</script>

<template>
  <div class="stand" :class="{ isWhole, isLit: light }" :style="light ?? undefined">
    <WorkLight v-if="light" :bot="bot.id" />
    <BotPicture :bot="bot.id" :size="38" :mark="mark" :face="face" is-live />
    <p class="words">
      <span class="cut" role="status"><template v-if="isSaid && !shown.isWork"><span aria-hidden="true">{{ shown.text }}</span><span class="hidden">{{ stoppedText(bot.name) }}</span></template><template v-else>{{ shown.isWork ? "" : shown.text }}</template></span>
      <button v-if="shown.isWork" type="button" class="link cut" title="Show the list in the profile" @click="emit('showWork')">{{ shown.text }}</button>
      <span v-if="shown.time" class="time">{{ shown.time }}</span>
      <span v-if="shown.back" class="back">· <button type="button" class="link" title="Show the reminders in the profile" @click="emit('showReminders')">{{ shown.back }}</button></span>
    </p>
    <StopButton v-if="turn !== null" :key="turn" :name="bot.name" :is-shown="turn === shownTurn" :is-locked="isStopping || !isConnected" @press="press(turn)" @to-field="emit('toField')" />
    <button v-if="stand.canTurnOn" type="button" class="small" :disabled="isSending" :aria-label="`Turn on ${bot.name}`" @click="emit('turnOn')">Turn on</button>
    <button v-if="again" id="choose-another" type="button" class="small" @click="emit('again')">{{ again }}</button>
  </div>
  <div class="stopNote" role="status">
    <p v-if="note" :class="isCalm ? 'details' : 'problem'">{{ noteText(note, bot.name) }} <button v-if="note.kind === 'notSure' && hasTerminal" type="button" class="link" @click="emit('openTerminal')">Open the terminal</button></p>
  </div>
</template>
