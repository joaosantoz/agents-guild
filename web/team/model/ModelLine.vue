<script setup lang="ts">
import { computed, ref, shallowRef } from "vue";
import type { BotModel, ModelAndEffort } from "../../../contract/model.ts";
import type { BotView } from "../../../contract/team.ts";
import type { Ask } from "../../connection.ts";
import type { Sent } from "../requests.ts";
import { modelRequests } from "./requests.ts";
import { changeLine, type LineAction, partsOf, usedText } from "./texts.ts";

const { bot, model, now, ask } = defineProps<{ readonly bot: BotView; readonly model: BotModel; readonly now: number; readonly ask: Ask }>();
const emit = defineEmits<{ choose: [wanted: ModelAndEffort | null]; ended: [] }>();

const requests = modelRequests((path, body) => ask(path, body), () => crypto.randomUUID());
const line = computed(() => changeLine(bot, model, now));
const parts = computed(() => (line.value && model.change ? partsOf(line.value.text, model.change) : []));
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
  isSending.value = true;
  refused.value = null;
  const sent = await request();
  isSending.value = false;
  if (sent.kind === "done") return emit("ended");
  const { code, message } = sent.refusal;
  if (code === "would_stop_work") return emit("choose", model.before);
  const isTooLate = action === "cancel" && code === "model_changing";
  refused.value = { change, message: isTooLate ? "It was too late to cancel. You can undo it when it ends." : message, isTooLate };
}

function act(action: LineAction): void {
  const { change, before } = model;
  if (action === "changeNow" || action === "chooseAnother") return emit("choose", null);
  if (!change || (action === "undo" && !before)) return;
  void send(change.id, action, () => (action === "undo" && before ? requests.undo(before.change) : requests[action === "cancel" ? "cancel" : "close"](change.id)));
}
</script>

<template>
  <div v-if="line" :class="['change', line.tone]">
    <p role="status"><template v-for="(part, index) in parts" :key="index"><span v-if="part.isName" class="part">{{ part.text }}</span><template v-else>{{ part.text }}</template></template></p>
    <button v-for="action in line.actions" :key="action" type="button" class="link" :disabled="isSending" :aria-label="labels[action]()" @click="act(action)">{{ names[action] }}</button>
  </div>
  <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
</template>
