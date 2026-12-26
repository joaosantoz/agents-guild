<script setup lang="ts">
import { computed, reactive, watch } from "vue";
import type { TeamState, TeamView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { keptTexts } from "../kept-page.ts";
import { noteName, noteTextIn } from "../kept-texts.ts";
import ProjectNotes from "./ProjectNotes.vue";
import { authorsKey, receivedText } from "./text.ts";

const { team, project, mark, isShown, ask } = defineProps<{ readonly team: NonNullable<TeamState>; readonly project: number | null; readonly mark: string | null; readonly isShown: boolean; readonly now: number; readonly ask: Ask }>();

const drafts = reactive<Record<number, { text: string; isDecision: boolean; cameBackAt: number | null }>>({});
const known = computed<TeamView | null>((previous) => (team.kind === "ready" ? team : (previous ?? null)));
const version = computed(() => `${mark} ${authorsKey(known.value?.bots ?? [], project ?? 0)}`);

function made(id: number): { text: string; isDecision: boolean; cameBackAt: number | null } {
  const own = known.value?.id ?? "";
  const kept = noteTextIn(keptTexts.read(own, noteName(id)));
  const draft = reactive({ text: kept?.text ?? "", isDecision: kept?.isDecision ?? false, cameBackAt: kept?.writtenAt ?? null });
  watch(() => [draft.text, draft.isDecision] as const, ([text, isDecision]) => {
    const writtenAt = Date.now();
    draft.cameBackAt = text && draft.cameBackAt !== null ? writtenAt : null;
    keptTexts.keep(own, noteName(id), text.trim() ? { text, isDecision, writtenAt } : null);
  }, { flush: "sync" });
  return draft;
}

function draftOf(id: number) {
  drafts[id] ??= made(id);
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
        <ProjectNotes :key="project" :team="known.id" :project="project" :draft="draftOf(project)" :bots="known.bots.filter((bot) => bot.project === project)" :version="version" :is-shown="isShown" :now="now" :ask="ask" />
      </KeepAlive>
    </template>
  </section>
</template>
