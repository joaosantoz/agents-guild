<script setup lang="ts">
import { computed, ref } from "vue";
import type { AgentView, WorkspaceView } from "../../contract/state.ts";
import type { Ask } from "../connection.ts";
import { type Refused, turnOff, turnOn } from "./requests.ts";
import { canTurnOff, canTurnOn, deletionText, problemText, stateText } from "./text.ts";
import TurnOffDialog from "./TurnOffDialog.vue";

const { workspaces, agents, areAgentsLive, ask } = defineProps<{ readonly workspaces: readonly WorkspaceView[]; readonly agents: readonly AgentView[]; readonly areAgentsLive: boolean; readonly ask: Ask }>();

const asked = ref<string | null>(null);
const sending = ref<string | null>(null);
const refused = ref<(Refused & { readonly name: string }) | null>(null);
const toTurnOff = computed(() => workspaces.find((workspace) => workspace.name === asked.value && canTurnOff(workspace)));
const refusalOf = (name: string) => (refused.value?.name === name ? refused.value.message : null);

async function send(name: string, request: () => Promise<Refused | null>): Promise<void> {
  if (sending.value !== null) return;
  sending.value = name;
  refused.value = null;
  const refusal = await request();
  sending.value = null;
  refused.value = refusal && { ...refusal, name };
  if (refusal?.code !== "new_agents") asked.value = null;
}

const start = (name: string) => send(name, () => turnOn(ask, name));

const stop = (name: string, seen: readonly AgentView[]) => send(name, () => turnOff(ask, name, seen.map(({ address, createdAtMilliseconds }) => ({ address, createdAtMilliseconds }))));

function open(name: string): void {
  refused.value = null;
  asked.value = name;
}
</script>

<template>
  <ul class="list">
    <li v-for="workspace in workspaces" :key="workspace.name" class="row">
      <div class="what">
        <p class="title" :title="workspace.name">{{ workspace.name }}</p>
        <p class="details">{{ workspace.template }}</p>
        <p v-if="deletionText(workspace, Date.now())" class="deletion">{{ deletionText(workspace, Date.now()) }}</p>
        <p v-if="problemText(workspace)" class="problem" role="alert">{{ problemText(workspace) }}</p>
        <p v-if="refusalOf(workspace.name)" class="problem" role="alert">{{ refusalOf(workspace.name) }}</p>
      </div>
      <div class="state">
        <p class="situation" :class="workspace.state">{{ stateText(workspace.state) }}</p>
        <p class="details">{{ workspace.acceptsTasks ? "Accepts tasks" : "Doesn't accept tasks" }}</p>
        <div v-if="canTurnOn(workspace) || canTurnOff(workspace)" class="actions">
          <button v-if="canTurnOn(workspace)" type="button" :disabled="sending !== null" :aria-label="`Turn on ${workspace.name}`" @click="start(workspace.name)">Turn on</button>
          <button v-if="canTurnOff(workspace)" type="button" :disabled="sending !== null" :aria-label="`Turn off ${workspace.name}`" @click="open(workspace.name)">Turn off…</button>
        </div>
      </div>
    </li>
  </ul>
  <TurnOffDialog
    v-if="toTurnOff"
    :key="toTurnOff.name"
    :workspace="toTurnOff"
    :agents="agents"
    :are-agents-live="areAgentsLive"
    :refusal="refusalOf(toTurnOff.name)"
    :is-sending="sending !== null"
    @confirm="(seen) => toTurnOff && stop(toTurnOff.name, seen)"
    @close="asked = null"
  />
</template>
