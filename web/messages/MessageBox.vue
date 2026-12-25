<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from "vue";
import type { AgentView } from "../../contract/state.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { keptDraft, notKeptText } from "../drafts.ts";
import { type Box, createBox, heldTexts, noBoxText, type Target } from "./box.ts";

const { ask, target, bots, agent = undefined } = defineProps<{ readonly ask: Ask; readonly target: Target; readonly bots: readonly BotView[]; readonly agent?: AgentView | undefined }>();

const isKept = ref(true);
const kept = keptDraft({ kind: "terminal", address: target.address, createdAtMilliseconds: target.createdAtMilliseconds }, () => localStorage, Date.now, (next) => (isKept.value = next));
const draft = ref(kept.first.text);
const stopText = ref("");
const actions = createBox(ask, target, kept, () => crypto.randomUUID(), (next) => {
  box.value = next;
  if (next.kind === "sent") draft.value = "";
});
const box = shallowRef<Box>(actions.first);

const boxTexts = { writing: "", sending: "Sending…", waiting: "Waiting for the agent. The message isn't sent if this terminal leaves the screen.", sent: "Sent.", unconfirmed: "Not confirmed. This text may have been sent already. Look at the terminal before you send it again." };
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
window.addEventListener("storage", actions.followOtherTab);
onUnmounted(() => {
  clearInterval(retry);
  window.removeEventListener("storage", actions.followOtherTab);
});
</script>

<template>
  <p v-if="agent?.noMessageBoxBecause" class="details">{{ noBoxText(agent, bots) }}</p>
  <form v-else-if="agent" class="box" @submit.prevent="actions.send(draft)">
    <textarea v-model="draft" rows="2" aria-label="Message" :readonly="box.kind === 'sending' || box.kind === 'waiting'" @input="actions.write(draft)" @keydown.meta.enter.prevent="actions.send(draft)" @keydown.ctrl.enter.prevent="actions.send(draft)" />
    <div class="boxActions">
      <p role="status" class="details">{{ statusText }}</p>
      <p v-if="!isKept" role="status" class="details">{{ notKeptText }}</p>
      <button v-if="agent.status === 'working' || agent.status === 'blocked'" type="button" :disabled="isStopping" @click="stop">Stop</button>
      <button v-if="agent.heldBecause || box.kind === 'unconfirmed'" type="button" @click="actions.release">The box is empty</button>
      <button v-if="box.kind === 'waiting'" type="button" @click="actions.cancel">Edit</button>
      <button v-else type="submit" :disabled="box.kind === 'sending' || box.kind === 'unconfirmed' || agent.heldBecause !== null || !draft.trim()">Send</button>
    </div>
  </form>
</template>
