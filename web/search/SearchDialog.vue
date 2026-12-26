<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, shallowRef, useTemplateRef } from "vue";
import type { SearchChoice, SearchResult } from "../../contract/search.ts";
import type { Ask } from "../connection.ts";
import { keptCaret } from "./caret.ts";
import { createSearchModel } from "./model.ts";
import { searchRequests } from "./requests.ts";
import { choices, plainPiece, segmentsOf, statusText, whereText } from "./text.ts";
import { closeAtOnce } from "../team/close-at-once.ts";

const { projects, ask, shortcut } = defineProps<{ readonly projects: readonly { readonly id: number; readonly name: string }[]; readonly ask: Ask; readonly shortcut: string }>();
const project = defineModel<number | null>("project", { required: true });
const emit = defineEmits<{ open: [project: number, result: SearchResult]; close: [] }>();

function after(milliseconds: number, run: () => void): () => void {
  const timer = setTimeout(run, milliseconds);
  return () => clearTimeout(timer);
}

const model = createSearchModel(searchRequests(ask).find, after, shallowRef);
const finding = computed(() => model.finding.value);
const results = computed(() => finding.value.answer?.results ?? []);
const dialog = useTemplateRef("dialog");
const list = useTemplateRef("list");
const field = useTemplateRef("field");

function choose(next: number): void {
  project.value = next;
  model.choose(next);
}

function narrow(only: SearchChoice | null): void {
  model.narrow(only);
  field.value?.focus();
}

function open(result: SearchResult | null): void {
  if (!result || !model.isCurrent() || model.project.value === null) return;
  closeAtOnce(dialog.value);
  emit("open", result.project?.id ?? model.project.value, result);
}

async function move(by: number): Promise<void> {
  model.move(by);
  await nextTick();
  list.value?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
}

function press(event: KeyboardEvent): void {
  if (event.isComposing) return;
  const { key } = event;
  if (key !== "ArrowDown" && key !== "ArrowUp" && key !== "Enter") return;
  event.preventDefault();
  if (key === "Enter") open(model.toOpen());
  else void move(key === "ArrowDown" ? 1 : -1);
}

const restoreCaret = keptCaret(() => document.activeElement);

function closed(): void {
  restoreCaret();
  emit("close");
}

onUnmounted(model.close);

onMounted(() => {
  const chosen = projects.find(({ id }) => id === project.value) ?? projects[0];
  if (chosen) choose(chosen.id);
  dialog.value?.showModal();
});
</script>

<template>
  <dialog ref="dialog" class="search" aria-label="Search" @cancel.prevent="closeAtOnce(dialog)" @close="closed">
    <div class="searchField">
      <input
        ref="field"
        :value="finding.text"
        autofocus
        type="text"
        role="combobox"
        aria-label="Search bots, rooms, messages and cards"
        placeholder="Search bots, rooms, messages and cards"
        aria-controls="search-results"
        aria-autocomplete="list"
        :aria-expanded="results.length > 0"
        :aria-activedescendant="results.length ? `search-result-${finding.selected}` : undefined"
        autocomplete="off"
        spellcheck="false"
        maxlength="200"
        @input="model.write(($event.target as HTMLInputElement).value)"
        @keydown="press"
      />
      <select v-if="projects.length > 1" :value="model.project.value" aria-label="Project" @change="choose(Number(($event.target as HTMLSelectElement).value))">
        <option v-for="{ id, name } in projects" :key="id" :value="id">{{ name }}</option>
      </select>
      <button type="button" @click="closeAtOnce(dialog)">Close</button>
    </div>
    <div class="periods" role="group" aria-label="What to search">
      <button v-for="[only, name] in choices" :key="name" type="button" :aria-pressed="finding.only === only" @mousedown.prevent @click="narrow(only)">{{ name }}</button>
    </div>
    <p v-if="finding.problem" class="problem" role="alert">{{ finding.problem }} <button type="button" class="link" @click="model.askAgain()">Search again</button></p>
    <p v-else-if="finding.answer && !finding.answer.isComplete" class="notice" role="status">Some texts aren't in the search yet, so a result may be missing. <button type="button" class="link" @click="model.askAgain()">Search again</button></p>
    <ul v-show="results.length" id="search-results" ref="list" role="listbox" aria-label="Results">
      <li v-for="(result, index) in results" :id="`search-result-${index}`" :key="`${result.kind} ${result.id}`" role="option" :aria-selected="index === finding.selected" @click="open(result)">
        <p class="details">{{ whereText(result, Date.now()) }}</p>
        <p class="text"><component :is="segment.isMatch ? 'mark' : 'span'" v-for="(segment, place) in segmentsOf(plainPiece(result))" :key="place">{{ segment.text }}</component></p>
      </li>
    </ul>
    <p class="details" role="status">{{ statusText(finding) }}</p>
    <p class="details">What was typed in a terminal, and its answer, isn't searched. {{ shortcut }}</p>
  </dialog>
</template>
