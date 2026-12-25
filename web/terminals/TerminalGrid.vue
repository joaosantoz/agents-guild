<script setup lang="ts">
import type { AgentView } from "../../contract/state.ts";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { layouts, type Layout, type OpenTerminal } from "./open.ts";
import TerminalPane from "./TerminalPane.vue";

const { agents } = defineProps<{ readonly terminals: readonly OpenTerminal[]; readonly layout: Layout; readonly token: string; readonly ask: Ask; readonly agents: readonly AgentView[]; readonly bots: readonly BotView[] }>();
defineEmits<{ close: [key: string]; layout: [layout: Layout] }>();

const agentOf = ({ address, createdAtMilliseconds }: OpenTerminal) => agents.find((agent) => agent.address === address && agent.createdAtMilliseconds === createdAtMilliseconds);
</script>

<template>
  <section class="terminals">
    <div class="layouts">
      <h2>Terminals</h2>
      <button v-for="choice in layouts" :key="choice" type="button" :aria-pressed="layout === choice" @click="$emit('layout', choice)">{{ choice }}</button>
    </div>
    <div class="grid" :class="`of-${layout}`">
      <TerminalPane v-for="terminal in terminals" :key="terminal.key" :target="terminal" :title="terminal.title" :token="token" :ask="ask" :bots="bots" :agent="agentOf(terminal)" @close="$emit('close', terminal.key)" />
    </div>
  </section>
</template>
