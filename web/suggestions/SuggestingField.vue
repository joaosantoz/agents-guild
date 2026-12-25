<script setup lang="ts">
import { computed, nextTick, shallowRef, useId, useTemplateRef, watch } from "vue";
import { boardRequests } from "../board/requests.ts";
import type { Ask } from "../connection.ts";
import { createSuggestions, type SuggestedProject } from "./model.ts";
import { type Place, placeOf, scrolledTo } from "./place.ts";

defineOptions({ inheritAttrs: false });
const { value, project, ask } = defineProps<{ readonly value: string; readonly project: SuggestedProject; readonly ask: Ask }>();

const doneCardsRead = 50;

const id = useId();
const field = useTemplateRef("field");
const list = useTemplateRef("list");
const model = createSuggestions(() => boardRequests(ask).list(project.id, doneCardsRead), () => project, shallowRef);
const shown = computed(() => model.shown.value);
const place = shallowRef<Place | null>(null);
const fieldHeight = shallowRef(0);
const position = computed(() => {
  const maxHeight = place.value ? `${place.value.height}px` : undefined;
  return place.value?.isAbove ? { maxHeight, bottom: "calc(100% + 4px)" } : { maxHeight, top: `${fieldHeight.value + 4}px` };
});

function look(): void {
  if (field.value) model.look(field.value.value, field.value.selectionStart);
}

function take(index: number): void {
  const taken = model.take(index);
  if (!taken || !field.value) return;
  const isBeforeSpace = /^\s/.test(field.value.value.slice(taken.end));
  field.value.focus();
  field.value.setSelectionRange(taken.start, taken.end);
  // The only way to write in a field that keeps Ctrl+Z. It also sends the input event.
  document.execCommand("insertText", false, isBeforeSpace ? taken.text : `${taken.text} `);
}

const keys: Readonly<Record<string, () => void>> = {
  ArrowDown: () => model.move(1),
  ArrowUp: () => model.move(-1),
  Enter: () => take(shown.value.selected),
  Escape: model.close,
};

function press(event: KeyboardEvent): void {
  const hasModifier = event.metaKey || event.ctrlKey || event.altKey || event.shiftKey;
  if (!shown.value.items.length || event.isComposing || hasModifier) return;
  const act = Object.hasOwn(keys, event.key) ? keys[event.key] : undefined;
  if (!act) {
    if (["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(event.key)) model.hide();
    return;
  }
  event.preventDefault();
  event.stopPropagation();
  act();
}

watch(() => value, (text) => text === "" && model.look("", 0));
watch(shown, async ({ items, problem }) => {
  if (!items.length && !problem) {
    place.value = null;
    return;
  }
  await nextTick();
  if (!field.value || !list.value) return;
  fieldHeight.value = field.value.offsetHeight;
  place.value = placeOf(field.value.getBoundingClientRect(), window.innerHeight, list.value.scrollHeight + list.value.offsetHeight - list.value.clientHeight, place.value?.isAbove ?? false);
  await nextTick();
  const line = list.value?.querySelector<HTMLElement>("[aria-selected=true]");
  if (line && list.value) list.value.scrollTop = scrolledTo({ top: line.offsetTop, height: line.offsetHeight }, { top: list.value.scrollTop, height: list.value.clientHeight });
});
defineExpose({ focus: () => field.value?.focus(), scrollIntoView: (options: ScrollIntoViewOptions) => field.value?.scrollIntoView(options) });
</script>

<template>
  <div class="suggesting">
    <!-- The list takes the key before the owner of the field, which looks if it was taken. -->
    <textarea ref="field" @keydown="press" v-bind="$attrs" :value="value" aria-autocomplete="list" :aria-controls="shown.items.length ? id : undefined" :aria-activedescendant="shown.items.length ? `${id}-${shown.selected}` : undefined" @input="look" @click="model.hide" @blur="model.hide"></textarea>
    <div v-if="shown.items.length || shown.problem" ref="list" class="suggestions" :style="position" @mousedown.prevent>
      <ul v-if="shown.items.length" :id="id" role="listbox" aria-label="Cards and rooms">
        <li v-for="(item, index) in shown.items" :id="`${id}-${index}`" :key="item.id" role="option" :aria-selected="index === shown.selected" @mousedown.prevent="take(index)">
          <span class="name">{{ item.name }}</span>
          <span class="details">{{ item.details }}</span>
        </li>
      </ul>
      <p v-if="shown.problem" class="details" role="status">{{ shown.problem }}</p>
    </div>
  </div>
</template>
