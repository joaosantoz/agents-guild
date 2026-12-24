<script setup lang="ts">
import { computed, reactive, ref } from "vue";
import type { TeamState, TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import ProjectNotes from "./ProjectNotes.vue";
import { authorsKey, notReceivedText } from "./text.ts";

const { team, mark, isShown, ask } = defineProps<{ readonly team: NonNullable<TeamState>; readonly mark: string | null; readonly isShown: boolean; readonly now: number; readonly ask: Ask }>();

const chosen = ref<number | null>(null);
const drafts = reactive<Record<number, { text: string; isDecision: boolean }>>({});
const known = computed<TeamView | null>((previous) => (team.kind === "ready" ? team : (previous ?? null)));
const projects = computed(() => known.value?.projects ?? []);
const project = computed(() => chosen.value ?? projects.value[0]?.id ?? null);
const version = computed(() => `${mark} ${authorsKey(known.value?.bots ?? [], project.value ?? 0)}`);

function draftOf(id: number) {
  drafts[id] ??= { text: "", isDecision: false };
  return drafts[id];
}
</script>

<template>
  <section aria-labelledby="notes-title">
    <header>
      <h2 id="notes-title">Notes</h2>
      <select v-if="project !== null" :value="project" aria-label="Project of the notes" @change="chosen = Number(($event.target as HTMLSelectElement).value)">
        <option v-for="{ id, name } in projects" :key="id" :value="id">{{ name }}</option>
      </select>
    </header>
    <p v-if="!known" class="problem" role="alert">The app can't read the team now.</p>
    <p v-else-if="project === null" class="empty">Create a project in Team, and then its notes.</p>
    <template v-else>
      <p class="empty">{{ notReceivedText }}</p>
      <ProjectNotes :key="project" :project="project" :draft="draftOf(project)" :version="version" :is-shown="isShown" :now="now" :ask="ask" />
    </template>
  </section>
</template>
