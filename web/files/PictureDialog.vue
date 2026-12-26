<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, useId, useTemplateRef, watch } from "vue";
import type { BotView } from "../../contract/team.ts";
import Icon from "../Icon.vue";
import { shownPath } from "../permissions/command-text.ts";
import CommandLine from "../permissions/CommandLine.vue";
import CopyPath from "./CopyPath.vue";
import FolderOwner from "./FolderOwner.vue";
import type { OpenedPicture } from "./provided.ts";
import { damaged, otherFolderOf } from "./texts.ts";

const { opened, bots } = defineProps<{ readonly opened: OpenedPicture; readonly bots: readonly BotView[] }>();
const emit = defineEmits<{ close: []; turn: [step: 1 | -1] }>();

// The dialog, its margins and its first line.
const [besideWidth, besideHeight] = [56, 120];

const other = computed(() => opened.shown && otherFolderOf(opened.shown.place, opened.asked.bot.id, bots));
const path = computed(() => other.value?.path ?? opened.file.path);
const ownerId = useId();
const among = computed(() => opened.among);
const number = computed(() => among.value.findIndex((one) => one.path === opened.file.path) + 1);
const dialog = useTemplateRef("dialog");
const closing = useTemplateRef("closing");
const isReal = ref(false);
const isDamaged = ref(false);
const problem = computed(() => (isDamaged.value ? damaged.message : opened.problem));
const url = ref("");
// The next picture takes the place of this one, so the dialog doesn't close and open its size while it is read.
const last = shallowRef({ width: 1, height: 1 });
const view = ref({ width: window.innerWidth, height: window.innerHeight });
// The size is the one of the server, because the browser can read another one in the picture.
const scale = computed(() => Math.min(1, Math.max(1, view.value.width - besideWidth) / last.value.width, Math.max(1, view.value.height - besideHeight) / last.value.height));
const size = computed(() => {
  const shown = isReal.value ? 1 : scale.value;
  return { width: `${last.value.width * shown}px`, height: `${last.value.height * shown}px` };
});

const free = () => URL.revokeObjectURL(url.value);
watch(() => opened.shown, (shown) => {
  free();
  isDamaged.value = false;
  url.value = shown ? URL.createObjectURL(shown.blob) : "";
  if (shown) last.value = shown;
}, { immediate: true });
watch(path, () => (isReal.value = false));

const measure = () => (view.value = { width: window.innerWidth, height: window.innerHeight });

function pressed(event: MouseEvent): void {
  const box = dialog.value?.getBoundingClientRect();
  if (!box || event.target !== dialog.value) return;
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.value?.close();
}

// In its real size, the arrows scroll the picture.
function turnByKey(event: KeyboardEvent): void {
  if ((event.key !== "ArrowLeft" && event.key !== "ArrowRight") || isReal.value || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  event.preventDefault();
  emit("turn", event.key === "ArrowLeft" ? -1 : 1);
}

onMounted(() => {
  window.addEventListener("resize", measure);
  dialog.value?.showModal();
  closing.value?.focus();
});
onUnmounted(() => {
  window.removeEventListener("resize", measure);
  free();
});
</script>

<template>
  <dialog ref="dialog" class="largePicture" aria-labelledby="name-of-picture" :aria-describedby="other?.owner ? ownerId : undefined" @close="emit('close')" @click="pressed" @keydown="turnByKey">
    <div class="pictureTop">
      <div class="pictureName">
        <h2 id="name-of-picture"><CommandLine :pieces="shownPath(path)" /></h2>
        <FolderOwner v-if="other?.owner" :id="ownerId" :bot="other.bot" :text="other.owner" />
      </div>
      <template v-if="among.length > 1 && number">
        <span role="status">{{ number }} of {{ among.length }}</span>
        <button type="button" class="small" :aria-disabled="number === 1" @click="emit('turn', -1)">Previous</button>
        <button type="button" class="small" :aria-disabled="number === among.length" @click="emit('turn', 1)">Next</button>
      </template>
      <button v-if="scale < 1 && opened.shown && !problem" type="button" class="small" :aria-pressed="isReal" @click="isReal = !isReal">Real size</button>
      <CopyPath :path="path" />
      <button ref="closing" type="button" class="round" aria-label="Close the picture" title="Close the picture" @click="dialog?.close()"><Icon name="close" /></button>
    </div>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
    <div v-else class="pictureBox" :tabindex="isReal ? 0 : -1" role="group" aria-label="Picture"><img v-if="url" :src="url" :alt="path" :style="size" @error="isDamaged = true"><div v-else :style="size" /></div>
  </dialog>
</template>
