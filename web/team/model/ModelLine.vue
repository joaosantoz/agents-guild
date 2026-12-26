<script setup lang="ts">
import { computed, nextTick, ref, shallowRef } from "vue";
import type { BotModel, ModelAndEffort } from "../../../contract/model.ts";
import type { BotView } from "../../../contract/team.ts";
import type { AgentRow } from "../../agents/rows.ts";
import type { Ask } from "../../connection.ts";
import { lastChoice } from "../../last-choice.ts";
import type { Sent } from "../requests.ts";
import { botText } from "../text.ts";
import ModelDialog from "./ModelDialog.vue";
import { modelRequests } from "./requests.ts";
import { authorTexts, changeLine, heldText, type LineAction, partsOf, usedText } from "./texts.ts";

// The profile has every line, and the conversation only the ones that wait, are being done or failed.
const { bot, model, row, now, ask, isOnlyUrgent = false } = defineProps<{ readonly bot: BotView; readonly model: BotModel; readonly row: AgentRow | null; readonly now: number; readonly ask: Ask; readonly isOnlyUrgent?: boolean }>();
// The button that had the focus may have left, so who shows the line says where the focus goes.
const emit = defineEmits<{ ended: [] }>();

const asked = shallowRef<{ readonly wanted: ModelAndEffort | null } | null>(null);
const choose = (wanted: ModelAndEffort | null) => (asked.value = { wanted });
defineExpose({ choose });

async function closed(): Promise<void> {
  asked.value = null;
  await nextTick();
  if (document.activeElement === document.body) emit("ended");
}

const requests = modelRequests((path, body) => ask(path, body), () => crypto.randomUUID());
const line = computed(() => (isOnlyUrgent && model.change?.kind === "done" ? null : changeLine(bot, model, now)));
const parts = computed(() => (line.value && model.change ? partsOf(line.value.text, model.change) : []));
const authors = computed(() => (line.value && model.change ? authorTexts(model.change) : []));
const held = computed(() => (isOnlyUrgent ? null : heldText(model, now)));
const isSending = ref(false);
const refused = shallowRef<{ readonly change: number; readonly message: string; readonly isTooLate: boolean } | null>(null);
const problem = computed(() => {
  const isOpen = model.change?.kind === "waiting" || model.change?.kind === "changing";
  return refused.value && refused.value.change === model.change?.id && (isOpen || !refused.value.isTooLate) ? refused.value.message : null;
});

const names: Readonly<Record<LineAction, string>> = { undo: "Undo", close: "Close", cancel: "Cancel", changeNow: "Change now…", chooseAnother: "Choose another…" };
const labels: Readonly<Record<LineAction, () => string>> = {
  undo: () => `Undo: ${bot.name} returns to ${model.before ? usedText(model.before) : "the one before"}`,
  close: () => `Close the notice about the model of ${bot.name}`,
  cancel: () => `Cancel the change of model of ${bot.name}`,
  changeNow: () => `Change now… the model of ${bot.name}`,
  chooseAnother: () => `Choose another… model for ${bot.name}`,
};

async function send(change: number, action: LineAction, request: () => Promise<Sent<unknown>>): Promise<void> {
  if (isSending.value) return;
  const isLast = lastChoice.hold();
  isSending.value = true;
  refused.value = null;
  const sent = await request();
  isSending.value = false;
  if (sent.kind === "done") {
    if (isLast()) emit("ended");
    return;
  }
  const { code, message } = sent.refusal;
  if (code === "would_stop_work" && isLast()) return void choose(model.before);
  const isTooLate = action === "cancel" && code === "model_changing";
  refused.value = { change, message: isTooLate ? "It was too late to cancel. You can undo it when it ends." : message, isTooLate };
}

function act(action: LineAction): void {
  const { change, before } = model;
  if (action === "changeNow" || action === "chooseAnother") return void choose(null);
  if (!change || (action === "undo" && !before)) return;
  void send(change.id, action, () => (action === "undo" && before ? requests.undo(before.change) : requests[action === "cancel" ? "cancel" : "close"](change.id)));
}
</script>

<template>
  <div v-if="line || problem || held" :class="isOnlyUrgent ? 'modelNotice' : null">
    <div v-if="line" :class="['change', line.tone]">
      <p role="status"><template v-for="(part, index) in parts" :key="index"><span v-if="part.isName" class="name">{{ part.text }}</span><template v-else>{{ part.text }}</template></template></p>
      <p v-for="text in authors" :key="text" class="details author">{{ text }}</p>
      <button v-for="action in line.actions" :key="action" type="button" class="link" :disabled="isSending" :aria-label="labels[action]()" @click="act(action)">{{ names[action] }}</button>
    </div>
    <p v-if="held" class="details held">{{ held }}</p>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  </div>
  <!-- The styles of the profile and of the conversation never reach the dialog. -->
  <Teleport to="body">
    <ModelDialog v-if="asked" :bot="bot" :model="model" :wanted="asked.wanted" :situation="botText(bot, row)" :now="now" :ask="ask" @close="closed" />
  </Teleport>
</template>
