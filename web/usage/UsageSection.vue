<script setup lang="ts">
import { computed, ref } from "vue";
import type { TeamState, TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import ProjectUsage from "./ProjectUsage.vue";
import type { Period } from "./table.ts";

const { team, project } = defineProps<{ readonly team: NonNullable<TeamState>; readonly project: number | null; readonly mark: string | null; readonly isShown: boolean; readonly ask: Ask }>();

const period = ref<Period>("today");
const known = computed<TeamView | null>((previous) => (team.kind === "ready" ? team : (previous ?? null)));
const usesClaudeCode = computed(() => (known.value?.bots ?? []).some((bot) => bot.project === project && bot.agent === "claude"));
</script>

<template>
  <section class="usage" aria-labelledby="usage-title">
    <header>
      <h2 id="usage-title">Usage</h2>
    </header>
    <KeepAlive>
      <ProjectUsage :key="project ?? 0" v-model:period="period" :project="project" :mark="mark" :is-shown="isShown" :uses-claude-code="usesClaudeCode" :ask="ask" />
    </KeepAlive>
  </section>
</template>
