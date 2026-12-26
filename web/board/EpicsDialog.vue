<script setup lang="ts">
import { computed, nextTick, onMounted, shallowRef, useTemplateRef, watch } from "vue";
import type { EpicView } from "../../contract/board.ts";
import { closeAtOnce } from "../team/close-at-once.ts";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import { createEpicsModel, progress, removalText } from "./epics.ts";
import type { BoardRequests } from "./requests.ts";

const { project, requests, epics, refresh } = defineProps<{ readonly project: number; readonly requests: BoardRequests; readonly epics: readonly EpicView[]; readonly refresh: () => Promise<void> }>();
const emit = defineEmits<{ close: []; show: [epic: number] }>();

const model = createEpicsModel({ project, requests, epics: () => epics, refresh, newIdentifier: () => crypto.randomUUID(), box: shallowRef });
const name = computed(() => model.name.value);
const renaming = computed(() => model.renaming.value);
const problem = computed(() => model.problem.value);
const isSending = computed(() => model.isSending.value);
const removing = computed(() => {
  const asked = model.removing.value;
  return epics.find(({ id }) => id === asked?.id) ?? asked;
});
const dialog = useTemplateRef("dialog");
const field = useTemplateRef("field");

const valueIn = (event: Event) => (event.target as HTMLInputElement).value;
const nameField = () => dialog.value?.querySelector<HTMLInputElement>(".epics input");

async function focusField(): Promise<void> {
  await nextTick();
  field.value?.focus();
}

async function focusRow(epic: number): Promise<void> {
  await nextTick();
  (nameField() ?? dialog.value?.querySelector<HTMLElement>(`[data-rename="${epic}"]`) ?? field.value)?.focus();
}

async function create(): Promise<void> {
  await model.create();
  await focusField();
}

async function startRename(epic: EpicView): Promise<void> {
  model.startRename(epic);
  await nextTick();
  nameField()?.select();
}

async function rename(epic: number): Promise<void> {
  await model.rename();
  await focusRow(epic);
}

function cancelRename(epic: number): void {
  model.cancelRename();
  void focusRow(epic);
}

function escape(event: KeyboardEvent): void {
  if (!renaming.value || event.isComposing) return;
  event.preventDefault();
  if (!isSending.value) cancelRename(renaming.value.id);
}

async function remove(): Promise<void> {
  await model.remove();
  if (!model.removing.value) await focusField();
}

function show(epic: number): void {
  closeAtOnce(dialog.value);
  emit("show", epic);
}

watch(() => epics, () => {
  if (model.follow()) void focusField();
});
onMounted(() => dialog.value?.showModal());
</script>

<template>
  <dialog ref="dialog" class="opened" aria-labelledby="epics-title" @keydown.esc="escape" @cancel.prevent="closeAtOnce(dialog)" @close="emit('close')">
    <header>
      <h2 id="epics-title">Epics</h2>
      <button type="button" @click="closeAtOnce(dialog)">Close</button>
    </header>
    <p v-if="problem && !removing" class="problem" role="alert">{{ problem }}</p>
    <form class="oneLine" @submit.prevent="create">
      <label>
        New epic
        <input ref="field" :value="name" required maxlength="60" autofocus @input="model.name.value = valueIn($event)" />
      </label>
      <button type="submit" :disabled="isSending">Create</button>
    </form>
    <p v-if="!epics.length" class="empty">No epics. An epic is a name that groups cards of this project.</p>
    <ul v-else class="epics">
      <li v-for="epic in epics" :key="epic.id">
        <form v-if="renaming?.id === epic.id" class="oneLine" @submit.prevent="rename(epic.id)">
          <label>
            Name
            <input :value="renaming.name" required maxlength="60" @input="model.writeRename(valueIn($event))" />
          </label>
          <button type="submit" :disabled="isSending">Save</button>
          <button type="button" :disabled="isSending" @click="cancelRename(epic.id)">Cancel</button>
        </form>
        <template v-else>
          <div class="what">
            <p class="name">{{ epic.name }}</p>
            <p class="details">{{ progress(epic) }}</p>
          </div>
          <div class="tools">
            <button v-if="epic.cardCount" type="button" :disabled="isSending" :aria-label="`Show cards of ${epic.name}`" @click="show(epic.id)">Show cards</button>
            <button type="button" :disabled="isSending" :data-rename="epic.id" :aria-label="`Rename ${epic.name}`" @click="startRename(epic)">Rename</button>
            <button type="button" :disabled="isSending" :aria-label="`Remove ${epic.name}`" @click="model.askRemoval(epic)">Remove…</button>
          </div>
        </template>
      </li>
    </ul>
  </dialog>
  <ConfirmDialog
    v-if="removing"
    :title="`Remove the epic ${removing.name}?`"
    :warning="null"
    :text="removalText(removing)"
    action="Remove"
    :refusal="problem || null"
    :is-sending="isSending"
    @confirm="remove"
    @close="model.cancelRemoval()"
  />
</template>
