<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import type { ApplicationState } from "../../contract/state.ts";
import type { TeamView } from "../../contract/team.ts";
import AgentList from "../agents/AgentList.vue";
import type { AgentRow } from "../agents/rows.ts";
import type { Ask } from "../connection.ts";
import { useTeamActions } from "../team/actions.ts";
import { restoreTitle, teamKey } from "../team/restored.ts";
import RestoredList from "../team/RestoredList.vue";
import WorkspaceList from "../workspaces/WorkspaceList.vue";

const { state, team, rows, wantedRestore } = defineProps<{ readonly state: ApplicationState; readonly team: TeamView | null; readonly rows: readonly AgentRow[]; readonly areAgentsLive: boolean; readonly now: number; readonly wantedRestore: { readonly id: number } | null; readonly ask: Ask }>();
const emit = defineEmits<{ open: [row: AgentRow] }>();

const { isSending, show } = useTeamActions();
const remote = computed(() => rows.filter(({ isRemote }) => isRemote));
const local = computed(() => rows.filter(({ isRemote }) => !isRemote));
const titleAt = (address: string) => rows.find((row) => row.address === address)?.title ?? address;
const isEmpty = computed(() => state.coder.kind === "off" && !rows.length && !team?.leftOver.length && !team?.restores.length);

const copies = useTemplateRef("copies");
const openRestores = ref<ReadonlySet<number>>(new Set());

function showRestore(id: number, isOpen: boolean): void {
  openRestores.value = new Set([...openRestores.value].filter((other) => other !== id).concat(isOpen ? id : []));
}

watch(() => wantedRestore, async (wanted) => {
  if (!wanted) return;
  showRestore(wanted.id, true);
  await nextTick();
  copies.value?.scrollIntoView();
}, { immediate: true });
</script>

<template>
  <section class="narrowPage" aria-label="Other terminals">
    <p v-if="isEmpty" class="empty">No other terminals.</p>
    <section v-if="state.coder.kind !== 'off'">
      <h2>Workspaces</h2>
      <WorkspaceList v-if="state.workspaces.length" :workspaces="state.workspaces" :agents="state.agents" :are-agents-live="areAgentsLive" :ask="ask" />
      <p v-else-if="state.coder.kind === 'checking'" class="empty">Asking Coder…</p>
      <p v-else-if="state.coder.kind === 'ready'" class="empty">No workspaces.</p>
      <p v-else class="empty">Unknown while Coder doesn't answer.</p>
    </section>
    <section v-if="remote.length || state.coder.kind !== 'off'">
      <h2>Agents on other computers</h2>
      <AgentList v-if="remote.length" :rows="remote" :ask="ask" @open="(row) => emit('open', row)" />
      <p v-else-if="state.terminals === 'connected'" class="empty">No agents.</p>
    </section>
    <section v-if="local.length">
      <h2>Agents on this computer</h2>
      <AgentList :rows="local" :ask="ask" @open="(row) => emit('open', row)" />
    </section>
    <section v-if="team?.leftOver.length">
      <h2>Terminals that no bot uses</h2>
      <ul class="list">
        <li v-for="terminal in team.leftOver" :key="`${terminal.address} ${terminal.createdAtMilliseconds}`" class="row">
          <div class="what">
            <p class="title">{{ titleAt(terminal.address) }}</p>
            <p class="details">{{ terminal.address }}, opened by the app for a bot</p>
          </div>
          <button type="button" class="small" :disabled="isSending" :aria-label="`Close the terminal ${terminal.address}`" @click="show({ kind: 'close', terminal })">Close…</button>
        </li>
      </ul>
    </section>
    <section v-if="team?.restores.length" ref="copies">
      <h2>Restored copies</h2>
      <details v-for="restore in team.restores" :key="restore.id" :open="openRestores.has(restore.id)" @toggle="({ currentTarget }) => showRestore(restore.id, (currentTarget as HTMLDetailsElement).open)">
        <summary>{{ restoreTitle(restore, now) }}</summary>
        <RestoredList v-if="openRestores.has(restore.id)" :restore="restore" :now="now" :ask="ask" :team-state="teamKey(team)" @send="(line) => show({ kind: 'sendRestored', line })" />
      </details>
    </section>
  </section>
</template>
