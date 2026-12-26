<script setup lang="ts">
import { ref, shallowRef, watch } from "vue";
import type { NoteAuthor, NoteChangeView } from "../../contract/notes.ts";
import BotPicture from "../list/BotPicture.vue";
import { timeText } from "../team/queue-text.ts";
import { createChangeList, type PartList } from "./list.ts";
import type { NoteRequests } from "./requests.ts";
import { changeTitle } from "./text.ts";

const { requests, version, isShown } = defineProps<{ readonly requests: NoteRequests; readonly version: string; readonly isShown: boolean; readonly now: number; readonly botOf: (author: NoteAuthor) => number | null }>();

const isOpen = ref(false);
const list = shallowRef<PartList<NoteChangeView>>({ items: [], left: 0, isRead: false, problem: null });
const actions = createChangeList(requests, (next) => (list.value = next));

watch(() => [version, isShown, isOpen.value] as const, () => {
  if (isShown && isOpen.value) void actions.refresh();
});
</script>

<template>
  <details class="noteChanges" @toggle="isOpen = ($event.target as HTMLDetailsElement).open">
    <summary>What changed</summary>
    <ol v-if="list.items.length" aria-label="Changes of the notes">
      <li v-for="change in list.items" :key="change.id">
        <BotPicture v-if="botOf(change.by) !== null" :bot="botOf(change.by) ?? 0" :size="20" />
        <p>{{ changeTitle(change) }} <span class="details">· {{ timeText(change.atMilliseconds, now) }}</span></p>
        <template v-if="change.after !== null">
          <p class="text"><span class="label">Before:</span> {{ change.before }}</p>
          <p class="text"><span class="label">After:</span> {{ change.after }}</p>
        </template>
        <p v-else class="text">{{ change.before }}</p>
      </li>
    </ol>
    <p v-else-if="list.isRead" class="empty">No changes are saved yet.</p>
    <p v-if="list.problem" class="problem" role="alert">{{ list.problem }}</p>
    <div class="actions">
      <button v-if="list.problem" type="button" @click="actions.refresh">Try again</button>
      <button v-else-if="list.left" type="button" @click="actions.more">Show more ({{ list.left }})</button>
    </div>
  </details>
</template>
