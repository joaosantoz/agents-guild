<script setup lang="ts">
import { nextTick, ref, useId, useTemplateRef } from "vue";
import Icon from "../Icon.vue";
import { createOpening, type Opened } from "../motion/opening.ts";
import { isByHand, mover, wayOf } from "../motion/page.ts";

type Item = { readonly id: number | string; readonly text: string; readonly isApart?: boolean };

defineOptions({ inheritAttrs: false });
const { items, chosen, isLocked = false } = defineProps<{ readonly items: readonly Item[]; readonly chosen: number | string | null; readonly label?: string; readonly isLocked?: boolean; readonly buttonClass: string }>();
const emit = defineEmits<{ choose: [id: number | string] }>();

const id = useId();
const isOpen = ref(false);
const root = useTemplateRef("root");
const button = useTemplateRef("button");
const menu = useTemplateRef("menu");
const opening = createOpening({ piece: mover.piece(), way: () => wayOf(isByHand()), away: () => ({ size: 0.9, opacity: 0 }), opens: 0.25, closes: 0.18 });
const lines = () => [...(menu.value?.querySelectorAll<HTMLElement>("[role^=menuitem]") ?? [])];

async function open(): Promise<void> {
  if (isLocked) return;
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

// Safari takes the focus out of the menu when a button is pressed. The menu would close by that, and the click of the same press would open it again.
function keepFocus(event: MouseEvent): void {
  if (isOpen.value) event.preventDefault();
}

function left({ relatedTarget }: FocusEvent): void {
  if (!root.value?.contains(relatedTarget as Node | null)) isOpen.value = false;
}
</script>

<template>
  <div ref="root" class="menuPlace" v-bind="$attrs" @focusout="left">
    <button ref="button" type="button" :class="buttonClass" :aria-label="label" :title="label" :aria-disabled="isLocked || undefined" aria-haspopup="menu" :aria-expanded="isOpen" :aria-controls="isOpen ? id : undefined" @mousedown="keepFocus" @click="isOpen ? close() : open()" @keydown.down.prevent="open"><slot /></button>
    <Transition :css="false" @enter="(element, done) => opening.enter(element as Element & Opened, done)" @leave="(element, done) => opening.leave(element as Element & Opened, done)">
      <div v-if="isOpen" :id="id" ref="menu" class="menu" role="menu" @keydown="press">
        <template v-for="item in items" :key="item.id">
          <hr v-if="item.isApart" />
          <button type="button" :role="chosen === null || item.isApart ? 'menuitem' : 'menuitemradio'" tabindex="-1" :aria-checked="chosen === null || item.isApart ? undefined : item.id === chosen" @click="choose(item)">
            <span class="cut">{{ item.text }}</span><Icon v-if="item.id === chosen" name="check" />
          </button>
        </template>
      </div>
    </Transition>
  </div>
</template>
