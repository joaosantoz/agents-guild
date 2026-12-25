<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, useTemplateRef } from "vue";
import Icon from "../Icon.vue";
import CopyPath from "./CopyPath.vue";
import type { OpenedPicture } from "./provided.ts";
import { damaged } from "./texts.ts";

const { opened } = defineProps<{ readonly opened: OpenedPicture }>();
const emit = defineEmits<{ close: [] }>();

// The dialog, its margins and its first line.
const [besideWidth, besideHeight] = [56, 120];

const { asked, blob, width, height } = opened;
const { path } = asked.file;
const url = URL.createObjectURL(blob);
const dialog = useTemplateRef("dialog");
const closing = useTemplateRef("closing");
const isReal = ref(false);
const isDamaged = ref(false);
const view = ref({ width: window.innerWidth, height: window.innerHeight });
// The size is the one of the server, because the browser can read another one in the picture.
const scale = computed(() => Math.min(1, Math.max(1, view.value.width - besideWidth) / width, Math.max(1, view.value.height - besideHeight) / height));
const size = computed(() => {
  const shown = isReal.value ? 1 : scale.value;
  return { width: `${width * shown}px`, height: `${height * shown}px` };
});

const measure = () => (view.value = { width: window.innerWidth, height: window.innerHeight });

function pressed(event: MouseEvent): void {
  const box = dialog.value?.getBoundingClientRect();
  if (!box || event.target !== dialog.value) return;
  if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.value?.close();
}

onMounted(() => {
  window.addEventListener("resize", measure);
  dialog.value?.showModal();
  closing.value?.focus();
});
onUnmounted(() => {
  window.removeEventListener("resize", measure);
  URL.revokeObjectURL(url);
});
</script>

<template>
  <dialog ref="dialog" class="picture" aria-labelledby="name-of-picture" @close="emit('close')" @click="pressed">
    <div class="pictureTop">
      <h2 id="name-of-picture">{{ path }}</h2>
      <button v-if="scale < 1 && !isDamaged" type="button" class="small" :aria-pressed="isReal" @click="isReal = !isReal">Real size</button>
      <CopyPath :path="path" />
      <button ref="closing" type="button" class="round" aria-label="Close the picture" title="Close the picture" @click="dialog?.close()"><Icon name="close" /></button>
    </div>
    <p v-if="isDamaged" class="problem" role="alert">{{ damaged.message }}</p>
    <div v-else class="pictureBox" :tabindex="isReal ? 0 : -1" role="group" aria-label="Picture"><img :src="url" :alt="path" :style="size" @error="isDamaged = true"></div>
  </dialog>
</template>
