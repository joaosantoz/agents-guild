<script setup lang="ts">
import { computed, onMounted, useTemplateRef } from "vue";
import type { AgentView, WorkspaceView } from "../../contract/state.ts";
import { closeAtOnce } from "../team/close-at-once.ts";
import { agentsToShow, agentText } from "./text.ts";

const props = defineProps<{ readonly workspace: WorkspaceView; readonly agents: readonly AgentView[]; readonly areAgentsLive: boolean; readonly refusal: string | null; readonly isSending: boolean }>();
const emit = defineEmits<{ confirm: [agents: readonly AgentView[]]; close: [] }>();

const dialog = useTemplateRef("dialog");
const shown = computed(() => agentsToShow(props.workspace, props.agents));
const isCertain = computed(() => props.areAgentsLive && props.workspace.acceptsTasks);
onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog ref="dialog" aria-labelledby="turn-off-title" @cancel.prevent="closeAtOnce(dialog)" @close="emit('close')">
    <h2 id="turn-off-title">Turn off {{ workspace.name }}?</h2>
    <p v-if="refusal" class="problem" role="alert">{{ refusal }}</p>
    <p v-if="!isCertain" class="problem">The workspace isn't answering. The app doesn't know if agents are working there.</p>
    <template v-if="shown.length">
      <p>These agents will be interrupted:</p>
      <ul class="list">
        <li v-for="agent in shown" :key="`${agent.address} ${agent.createdAtMilliseconds}`" class="row">
          <div class="what">
            <p class="title" :title="agent.title">{{ agent.title }}</p>
            <p class="details">{{ agent.agent }} · {{ agent.address }}</p>
          </div>
          <p class="situation">{{ agentText(agent) }}</p>
        </li>
      </ul>
    </template>
    <p v-else-if="isCertain">No agent is working there.</p>
    <p class="details">Every program in the workspace ends. Files outside its permanent disk can be lost.</p>
    <div class="actions">
      <button type="button" autofocus @click="closeAtOnce(dialog)">Cancel</button>
      <button type="button" class="danger" :disabled="isSending" @click="emit('confirm', shown)">Turn off</button>
    </div>
  </dialog>
</template>
