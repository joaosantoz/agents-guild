<script setup lang="ts">
import { onMounted, onUnmounted, useId, useTemplateRef } from "vue";
import type { BotView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import { canArchive } from "../team/archive.ts";
import { usePin } from "./usePin.ts";

const { bot, bots, project, ask } = defineProps<{ readonly bot: BotView; readonly bots: readonly BotView[]; readonly project: string | null; readonly left: number; readonly top: number; readonly ask: Ask }>();
// "back" gives the focus to the row again.
const emit = defineEmits<{ close: []; back: []; archive: [] }>();

const why = useId();
const root = useTemplateRef("root");
const item = useTemplateRef("item");
const { pin, problem, isSending, press } = usePin(ask, () => bot, () => bots, () => project);

const leave = () => emit("close");
function goneFrom({ relatedTarget }: FocusEvent): void {
  if (!root.value?.contains(relatedTarget as Node | null)) leave();
}

async function choose(): Promise<void> {
  // A menu that closed meanwhile doesn't take the focus from where it is now.
  if ((await press()) && root.value) emit("back");
}

function step({ target }: KeyboardEvent, by: number): void {
  const items = [...(root.value?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
  items.at((items.indexOf(target as HTMLElement) + by) % items.length)?.focus();
}

onMounted(() => {
  item.value?.focus();
  window.addEventListener("resize", leave);
});
onUnmounted(() => window.removeEventListener("resize", leave));
</script>

<template>
  <div ref="root" class="menu pinMenu" :style="{ left: `min(${left}px, calc(100vw - 290px))`, top: `min(${top}px, calc(100vh - 120px))` }" @focusout="goneFrom" @contextmenu.prevent @keydown.stop @keydown.esc.prevent="emit('back')" @keydown.tab.prevent="emit('back')" @keydown.down.prevent="step($event, 1)" @keydown.up.prevent="step($event, -1)">
    <div role="menu" :aria-label="bot.name">
      <button ref="item" type="button" role="menuitem" tabindex="-1" :aria-disabled="pin.isFull || isSending || undefined" :aria-describedby="problem ? why : undefined" @click="choose">{{ pin.text }}</button>
      <button v-if="canArchive(bot)" type="button" role="menuitem" tabindex="-1" @click="emit('archive')">Archive…</button>
    </div>
    <p v-if="problem" :id="why" role="alert">{{ problem }}</p>
  </div>
</template>
