<script setup lang="ts">
import { nextTick, useTemplateRef } from "vue";
import type { AgentView } from "../../contract/state.ts";
import type { BotView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import type { Ask } from "../connection.ts";
import { layouts, nextTerminalOf, type Layout, type OpenTerminal } from "./open.ts";
import TerminalPane from "./TerminalPane.vue";

const { agents, bots, rows } = defineProps<{ readonly terminals: readonly OpenTerminal[]; readonly layout: Layout; readonly token: string; readonly ask: Ask; readonly agents: readonly AgentView[]; readonly bots: readonly BotView[]; readonly rows: readonly AgentRow[] }>();
const emit = defineEmits<{ close: [key: string]; layout: [layout: Layout]; replace: [key: string, next: OpenTerminal] }>();
const panes = useTemplateRef("panes");

const agentOf = ({ address, createdAtMilliseconds }: OpenTerminal) => agents.find((agent) => agent.address === address && agent.createdAtMilliseconds === createdAtMilliseconds);

async function goOn(key: string, next: OpenTerminal): Promise<void> {
  emit("replace", key, next);
  await nextTick();
  panes.value?.find((pane) => pane?.isOf(next))?.focus();
}
</script>

<template>
  <section class="terminals">
    <div class="layouts">
      <h2>Terminals</h2>
      <button v-for="choice in layouts" :key="choice" type="button" :aria-pressed="layout === choice" @click="$emit('layout', choice)">{{ choice }}</button>
    </div>
    <div class="grid" :class="`of-${layout}`">
      <TerminalPane v-for="terminal in terminals" ref="panes" :key="terminal.key" :target="terminal" :title="terminal.title" :token="token" :ask="ask" :bots="bots" :agent="agentOf(terminal)" :next="nextTerminalOf(terminal, bots, rows)" @go-on="(next) => goOn(terminal.key, next)" @close="$emit('close', terminal.key)" />
    </div>
  </section>
</template>
