<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from "vue";
import type { BotView } from "../../contract/team.ts";
import Icon from "../Icon.vue";
import BotPicture from "../list/BotPicture.vue";
import type { Face } from "../bots/motion.ts";
import type { OldModel } from "./model.ts";
import { useFolderChanges } from "../team/folder/asked.ts";
import OldQuestion from "./OldQuestion.vue";
import { closesText, confirmText, missingTexts, noMessage, rowText, unreadFolder, waitingText } from "./text.ts";

// "reason" is why the last choice didn't open. "above" changes when what is above the choice appears or leaves.
const { bot, model, waiting, reason, isLocked, now, above } = defineProps<{ readonly bot: BotView; readonly face: Face; readonly model: OldModel; readonly waiting: number; readonly reason: string | null; readonly isLocked: boolean; readonly now: number; readonly above: number | null }>();
const emit = defineEmits<{ started: [work: Promise<boolean>] }>();

const folderChanges = useFolderChanges();
const root = useTemplateRef("root");
const isOn = computed(() => bot.state.kind !== "off");
const answer = computed(() => (model.reading.value.kind === "read" ? model.reading.value.answer : null));
const rows = computed(() => (answer.value?.conversations ?? []).map((one) => ({ id: one.id, isPresent: isOn.value && answer.value?.present?.id === one.id, ...rowText(one, bot.name, now) })));
const isNewPresent = computed(() => isOn.value && answer.value?.present?.isNew === true);
const cannotChoose = computed(() => isLocked || model.isSending.value);
const top = computed(() => {
  const problem = model.problem.value;
  if (!problem) return reason;
  return problem.row === null ? problem.text : null;
});
const address = computed(() => model.problem.value?.address ?? null);
const asked = computed(() => rows.value.find(({ id }) => id === model.question.value) ?? null);
const texts = computed(() => [...(isOn.value ? [closesText(bot.name)] : []), confirmText(bot.name)]);

// The rows move with what is above them, and the second click of a double click could turn the bot on. A key goes to the row that has the focus, so it always counts.
const millisecondsOfMove = 500;
let movedAt = -millisecondsOfMove;
watch(() => above, () => {
  movedAt = performance.now();
}, { flush: "post" });

function choose(event: MouseEvent, row: string | null): void {
  if (event.detail > 0 && performance.now() - movedAt < millisecondsOfMove) return;
  void follow(model.choose(row), row);
}

// The row was locked while the server answered, so it lost the focus.
async function follow(work: Promise<boolean>, row: string | null): Promise<void> {
  emit("started", work);
  if (await work) return;
  await nextTick();
  if (document.activeElement !== document.body) return;
  root.value?.querySelector<HTMLElement>(`[data-old="${row ?? "new"}"]:enabled`)?.focus();
}

// The row was locked when the question opened, so the browser has nothing to give the focus back to.
async function cancel(): Promise<void> {
  const row = model.question.value;
  model.cancel();
  await nextTick();
  root.value?.querySelector<HTMLElement>(`[data-old="${row}"]:enabled`)?.focus();
}

function confirm(): void {
  const row = model.question.value;
  void follow(model.confirm(), row);
}
</script>

<template>
  <div id="old-conversations" ref="root" class="olds" :class="{ isLocked: isLocked && !model.isSending.value }">
    <slot />
    <div class="asks">
      <BotPicture :bot="bot.id" :size="72" :face="face" is-live />
      <h2 id="old-title">Which conversation does {{ bot.name }} continue?</h2>
      <p v-if="rows.length">They began in its folder, outside of this app.</p>
      <p v-if="waitingText(waiting, bot.name)" class="goes">{{ waitingText(waiting, bot.name) }}</p>
    </div>
    <p v-if="top" class="problem" role="alert">{{ top }}<template v-if="address"> It is in the terminal {{ address }}.</template><template v-if="model.problem.value?.isFolderMissing">{{ " " }}<button type="button" class="link" @click="folderChanges.ask(bot.id, true)">Change folder…</button></template></p>
    <p v-if="model.reading.value.kind === 'failed'" class="problem" role="alert">{{ unreadFolder }} <button type="button" class="link" :disabled="cannotChoose" @click="model.read()">Try again</button></p>
    <ul v-if="rows.length" aria-labelledby="old-title">
      <li v-for="row in rows" :key="row.id">
        <button type="button" :data-old="row.id" :disabled="cannotChoose || row.isPresent" :aria-describedby="model.problem.value?.row === row.id ? 'old-problem' : undefined" @click="choose($event, row.id)">
          <span class="when"><span v-if="row.isPresent" class="now">Now</span>{{ row.when }}<template v-if="row.author"> · {{ row.author }}</template></span>
          <span class="last" :class="{ none: row.text === null }">{{ row.text ?? noMessage }}</span>
        </button>
        <p v-if="model.problem.value?.row === row.id" id="old-problem" class="problem" role="alert">{{ model.problem.value.text }}</p>
      </li>
    </ul>
    <ul class="fresh" aria-label="Or begin again">
      <li>
        <button type="button" data-old="new" :disabled="cannotChoose || isNewPresent" @click="choose($event, null)"><Icon name="plus" />New conversation<span v-if="isNewPresent" class="now">Now</span></button>
      </li>
    </ul>
    <p v-for="text in answer ? missingTexts(answer) : []" :key="text" class="also">{{ text }}</p>
    <Teleport to="body">
      <OldQuestion v-if="asked" :key="asked.id" :title="`Continue this conversation with ${bot.name}?`" :row="asked" :texts="texts" @confirm="confirm" @close="cancel" />
    </Teleport>
  </div>
</template>
