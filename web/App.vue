<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef } from "vue";
import type { ApplicationState } from "../contract/state.ts";
import AgentList from "./agents/AgentList.vue";
import { attentionText, receivedTimes, rowsOf, type ReceivedTimes } from "./agents/rows.ts";
import { askServer, followServer, serverAt, type Connection } from "./connection.ts";
import { noticesOf } from "./notices.ts";
import TaskForm from "./tasks/TaskForm.vue";
import TeamSection from "./team/TeamSection.vue";
import WorkspaceList from "./workspaces/WorkspaceList.vue";

const { token } = defineProps<{ readonly token: string | null }>();

const state = shallowRef<ApplicationState | null>(null);
const connection = ref<Connection>(token === null ? "refused" : "connecting");
const received = shallowRef<ReceivedTimes>(new Map());
const now = ref(Date.now());
const isTaskOpen = ref(false);
const ask = (path: string, body?: unknown) => askServer(path, token ?? "", body);

const rows = computed(() => rowsOf(state.value?.agents ?? [], received.value, now.value));
const remote = computed(() => rows.value.filter(({ isRemote }) => isRemote));
const local = computed(() => rows.value.filter(({ isRemote }) => !isRemote));
const localAttention = computed(() => attentionText(local.value));
const notices = computed(() => noticesOf(connection.value, state.value));

function show(next: ApplicationState): void {
  now.value = Date.now();
  received.value = receivedTimes(received.value, next.agents, now.value);
  state.value = next;
}

if (token !== null) followServer({ ...serverAt(location, token), onState: show, onConnection: (next) => (connection.value = next) });
const clock = setInterval(() => (now.value = Date.now()), 1000);
onUnmounted(() => clearInterval(clock));
</script>

<template>
  <header>
    <h1>agents-guild</h1>
    <button v-if="state && !isTaskOpen" type="button" @click="isTaskOpen = true">New task</button>
  </header>
  <div role="status" class="notices">
    <p v-for="notice in notices" :key="notice" class="notice">{{ notice }}</p>
  </div>
  <main v-if="state">
    <TaskForm v-if="isTaskOpen" :ask="ask" :workspaces="state.workspaces" :now="now" @close="isTaskOpen = false" />
    <section v-if="state.coder.kind !== 'off'">
      <h2>Workspaces</h2>
      <WorkspaceList v-if="state.workspaces.length" :workspaces="state.workspaces" :agents="state.agents" :are-agents-live="connection === 'connected' && state.terminals === 'connected'" :ask="ask" />
      <p v-else-if="state.coder.kind === 'checking'" class="empty">Asking Coder…</p>
      <p v-else-if="state.coder.kind === 'ready'" class="empty">No workspaces.</p>
      <p v-else class="empty">Unknown while Coder doesn't answer.</p>
    </section>
    <TeamSection v-if="state.team" :team="state.team" :rows="rows" :are-agents-live="connection === 'connected' && state.terminals === 'connected'" :ask="ask" />
    <section>
      <h2>Agents in workspaces</h2>
      <AgentList v-if="remote.length" :rows="remote" />
      <p v-else-if="state.terminals === 'connected'" class="empty">No agents.</p>
    </section>
    <details v-if="local.length">
      <summary>
        <h2>Agents on this computer</h2>
        <span class="count">{{ local.length }}</span>
        <span v-if="localAttention" class="attention">{{ localAttention }}</span>
      </summary>
      <AgentList :rows="local" />
    </details>
  </main>
  <p v-else-if="connection === 'connecting'" class="empty">Connecting…</p>
</template>
