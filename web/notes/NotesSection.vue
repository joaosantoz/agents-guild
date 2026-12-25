<script setup lang="ts">
import { computed, reactive } from "vue";
import type { TeamState, TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import ProjectNotes from "./ProjectNotes.vue";
import { authorsKey, receivedText } from "./text.ts";

const { team, project, mark, isShown, ask } = defineProps<{ readonly team: NonNullable<TeamState>; readonly project: number | null; readonly mark: string | null; readonly isShown: boolean; readonly now: number; readonly ask: Ask }>();

const drafts = reactive<Record<number, { text: string; isDecision: boolean }>>({});
const known = computed<TeamView | null>((previous) => (team.kind === "ready" ? team : (previous ?? null)));
const version = computed(() => `${mark} ${authorsKey(known.value?.bots ?? [], project ?? 0)}`);

function draftOf(id: number) {
  drafts[id] ??= { text: "", isDecision: false };
  return drafts[id];
}
</script>

<template>
  <section class="notes" aria-labelledby="notes-title">
    <header>
      <h2 id="notes-title">Notes</h2>
    </header>
    <p v-if="!known" class="problem" role="alert">The app can't read the team now.</p>
    <p v-else-if="project === null" class="empty">Create a project in Team, and then its notes.</p>
    <template v-else>
      <p class="empty">{{ receivedText }}</p>
      <KeepAlive>
        <ProjectNotes :key="project" :project="project" :draft="draftOf(project)" :bots="known.bots.filter((bot) => bot.project === project)" :version="version" :is-shown="isShown" :now="now" :ask="ask" />
      </KeepAlive>
    </template>
  </section>
</template>
