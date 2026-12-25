<script setup lang="ts">
import { nextTick, ref, useId, useTemplateRef } from "vue";
import Icon from "../Icon.vue";

type Item = { readonly id: number | string; readonly text: string };

defineOptions({ inheritAttrs: false });
const { items, chosen } = defineProps<{ readonly items: readonly Item[]; readonly chosen: number | string | null; readonly label?: string; readonly buttonClass: string }>();
const emit = defineEmits<{ choose: [id: number | string] }>();

const id = useId();
const isOpen = ref(false);
const root = useTemplateRef("root");
const button = useTemplateRef("button");
const menu = useTemplateRef("menu");
const lines = () => [...(menu.value?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];

async function open(): Promise<void> {
  isOpen.value = true;
  await nextTick();
  lines()[Math.max(0, items.findIndex((item) => item.id === chosen))]?.focus();
}

function close(): void {
  isOpen.value = false;
  button.value?.focus();
}

function choose(item: Item): void {
  close();
  emit("choose", item.id);
}

function press(event: KeyboardEvent): void {
  const all = lines();
  const at = all.indexOf(document.activeElement as HTMLElement);
  const next = { ArrowDown: (at + 1) % all.length, ArrowUp: (at - 1 + all.length) % all.length, Home: 0, End: all.length - 1 }[event.key];
  if (event.key === "Escape") close();
  else if (next === undefined) return;
  else all[next]?.focus();
  event.preventDefault();
  event.stopPropagation();
}

function left({ relatedTarget }: FocusEvent): void {
  if (!root.value?.contains(relatedTarget as Node | null)) isOpen.value = false;
}
defineExpose({ focus: () => button.value?.focus() });
</script>

<template>
  <div ref="root" class="menuPlace" v-bind="$attrs" @focusout="left">
    <button ref="button" type="button" :class="buttonClass" :aria-label="label" :title="label" aria-haspopup="menu" :aria-expanded="isOpen" :aria-controls="isOpen ? id : undefined" @click="isOpen ? close() : open()" @keydown.down.prevent="open"><slot /></button>
    <div v-if="isOpen" :id="id" ref="menu" class="menu" role="menu" @keydown="press">
      <button v-for="item in items" :key="item.id" type="button" :role="chosen === null ? 'menuitem' : 'menuitemradio'" tabindex="-1" :aria-checked="chosen === null ? undefined : item.id === chosen" @click="choose(item)">
        <span class="cut">{{ item.text }}</span><Icon v-if="item.id === chosen" name="check" />
      </button>
    </div>
  </div>
</template>
