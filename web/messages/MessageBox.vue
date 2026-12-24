<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from "vue";
import type { AgentView } from "../../contract/state.ts";
import type { Ask } from "../connection.ts";
import { type Box, createBox, heldTexts, noBoxTexts, type Target } from "./box.ts";

const { ask, target, agent = undefined } = defineProps<{ readonly ask: Ask; readonly target: Target; readonly agent?: AgentView | undefined }>();

const box = shallowRef<Box>({ kind: "writing" });
const draft = ref("");
const stopText = ref("");
const actions = createBox(ask, target, () => crypto.randomUUID(), (next) => {
  box.value = next;
  if (next.kind === "sent") draft.value = "";
});

const boxTexts = { writing: "", sending: "Sending…", waiting: "Waiting for the agent. The message is dropped if this terminal leaves the screen.", sent: "Sent.", unconfirmed: "Not confirmed. Look at the terminal before you send again." };
const statusText = computed(() => {
  const own = box.value.kind === "refused" ? box.value.reason : boxTexts[box.value.kind];
  const held = agent?.heldBecause ? heldTexts[agent.heldBecause] : "";
  return [own, held, stopText.value].filter(Boolean).join(" ");
});

const isStopping = ref(false);

async function stop(): Promise<void> {
  isStopping.value = true;
  stopText.value = "";
  stopText.value = await actions.stop();
  isStopping.value = false;
}

watch(() => [agent?.status, agent?.heldBecause], () => {
  stopText.value = "";
  void actions.offer(agent);
});
const retry = setInterval(() => void actions.offer(agent), 1000);
onUnmounted(() => clearInterval(retry));
</script>

<template>
  <p v-if="agent?.noMessageBoxBecause" class="details">{{ noBoxTexts[agent.noMessageBoxBecause] }}</p>
  <form v-else-if="agent" class="box" @submit.prevent="actions.send(draft)">
    <textarea v-model="draft" rows="2" aria-label="Message" :readonly="box.kind === 'sending' || box.kind === 'waiting'" @keydown.meta.enter.prevent="actions.send(draft)" @keydown.ctrl.enter.prevent="actions.send(draft)" />
    <div class="boxActions">
      <p role="status" class="details">{{ statusText }}</p>
      <button v-if="agent.status === 'working' || agent.status === 'blocked'" type="button" :disabled="isStopping" @click="stop">Stop</button>
      <button v-if="agent.heldBecause || box.kind === 'unconfirmed'" type="button" @click="actions.release">The box is empty</button>
      <button v-if="box.kind === 'waiting'" type="button" @click="actions.cancel">Edit</button>
      <button v-else type="submit" :disabled="box.kind === 'sending' || box.kind === 'unconfirmed' || agent.heldBecause !== null || !draft.trim()">Send</button>
    </div>
  </form>
</template>
