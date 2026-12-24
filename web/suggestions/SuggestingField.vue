<script setup lang="ts">
import { computed, nextTick, shallowRef, useId, useTemplateRef, watch } from "vue";
import { boardRequests } from "../board/requests.ts";
import type { Ask } from "../connection.ts";
import { createSuggestions, type SuggestedProject } from "./model.ts";

defineOptions({ inheritAttrs: false });
const { value, project, ask } = defineProps<{ readonly value: string; readonly project: SuggestedProject; readonly ask: Ask }>();

const doneCardsRead = 50;

const id = useId();
const field = useTemplateRef("field");
const list = useTemplateRef("list");
const model = createSuggestions(() => boardRequests(ask).list(project.id, doneCardsRead), () => project, shallowRef);
const shown = computed(() => model.shown.value);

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
watch(shown, async ({ items }) => {
  if (!items.length) return;
  await nextTick();
  list.value?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
});
defineExpose({ focus: () => field.value?.focus(), scrollIntoView: (options: ScrollIntoViewOptions) => field.value?.scrollIntoView(options) });
</script>

<template>
  <div class="suggesting">
    <textarea ref="field" v-bind="$attrs" :value="value" aria-autocomplete="list" :aria-controls="shown.items.length ? id : undefined" :aria-activedescendant="shown.items.length ? `${id}-${shown.selected}` : undefined" @input="look" @keydown="press" @click="model.hide" @blur="model.hide"></textarea>
    <ul v-if="shown.items.length" :id="id" ref="list" role="listbox" aria-label="Cards and rooms">
      <li v-for="(item, index) in shown.items" :id="`${id}-${index}`" :key="item.id" role="option" :aria-selected="index === shown.selected" @mousedown.prevent="take(index)">
        <span>{{ item.name }}</span>
        <span class="details">{{ item.details }}</span>
      </li>
    </ul>
    <p v-if="shown.problem" class="details" role="status">{{ shown.problem }}</p>
  </div>
</template>
