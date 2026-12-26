<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { NoteAuthor, NoteChangeView } from "../../contract/notes.ts";
import BotPicture from "../list/BotPicture.vue";
import { timeText } from "../team/queue-text.ts";
import { createChangeList, type PartList } from "./list.ts";
import type { NoteRequests } from "./requests.ts";
import { alreadyText, changeTitle, removalsToUndo } from "./text.ts";
import { unlessRefused } from "../refused.ts";

const { requests, version, isShown } = defineProps<{ readonly requests: NoteRequests; readonly version: string; readonly isShown: boolean; readonly now: number; readonly botOf: (author: NoteAuthor) => number | null }>();
const emit = defineEmits<{ restored: [] }>();

const isOpen = ref(false);
const list = shallowRef<PartList<NoteChangeView>>({ items: [], left: 0, isRead: false, problem: null });
const actions = createChangeList(requests, (next) => (list.value = next));

const sending = ref<number | null>(null);
const said = shallowRef<{ readonly change: number; readonly text: string; readonly isRefusal: boolean } | null>(null);
const summary = useTemplateRef("summary");
const removals = computed(() => removalsToUndo(list.value.items));

async function bringBack({ id, note }: NoteChangeView, { currentTarget }: Event): Promise<void> {
  if (sending.value !== null) return;
  sending.value = id;
  said.value = null;
  const sent = await requests.restore(note);
  if (sent.kind === "refused") said.value = { change: id, text: sent.message, isRefusal: true };
  else if (sent.answer.kind === "alreadyThere") said.value = { change: id, text: alreadyText(sent.answer.note), isRefusal: false };
  else {
    emit("restored");
    await actions.refresh();
    // The button leaves the page with the focus. Who went on to another place stays there.
    if (document.activeElement === currentTarget || document.activeElement === document.body) summary.value?.focus();
  }
  sending.value = null;
}

watch(() => [version, isShown, isOpen.value] as const, () => {
  if (isShown && isOpen.value) void actions.refresh();
});
</script>

<template>
  <details class="noteChanges" @toggle="isOpen = ($event.target as HTMLDetailsElement).open">
    <summary ref="summary">What changed</summary>
    <ol v-if="list.items.length" aria-label="Changes of the notes">
      <li v-for="change in list.items" :key="change.id">
        <BotPicture v-if="botOf(change.by) !== null" :bot="botOf(change.by) ?? 0" :size="20" />
        <div class="changeTitle">
          <p>{{ changeTitle(change) }} <span class="details">· {{ timeText(change.atMilliseconds, now) }}</span></p>
          <button v-if="removals.has(change.id)" type="button" :aria-label="`Bring back note ${change.note}`" :aria-disabled="sending !== null" @click="bringBack(change, $event)">Bring back</button>
        </div>
        <template v-if="change.after !== null">
          <p class="text"><span class="label">Before:</span> {{ change.before }}</p>
          <p class="text"><span class="label">After:</span> {{ change.after }}</p>
        </template>
        <p v-else class="text">{{ change.before }}</p>
        <p v-if="removals.has(change.id) && said?.change === change.id && said.isRefusal" class="problem" role="alert">{{ said.text }}</p>
        <p v-if="removals.has(change.id)" class="details" role="status">{{ said?.change === change.id && !said.isRefusal ? said.text : "" }}</p>
      </li>
    </ol>
    <p v-else-if="list.isRead" class="empty">No changes are saved yet.</p>
    <p v-if="unlessRefused(list.problem)" class="problem" role="alert">{{ list.problem }}</p>
    <div class="actions">
      <button v-if="unlessRefused(list.problem)" type="button" @click="actions.refresh">Try again</button>
      <button v-else-if="!list.problem && list.left" type="button" @click="actions.more">Show more ({{ list.left }})</button>
    </div>
  </details>
</template>
