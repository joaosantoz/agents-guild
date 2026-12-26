<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, useTemplateRef, watch } from "vue";
import Icon from "../Icon.vue";

// `known` is the size, when the page has it before the picture. `isFirst` and `isLast` are null when there is only one picture.
const { picture, known = null, alt } = defineProps<{ readonly known?: { readonly width: number; readonly height: number } | null; readonly picture: { readonly blob: Blob; readonly width: number; readonly height: number } | null; readonly alt: string; readonly hasProblem: boolean; readonly isFirst: boolean | null; readonly isLast: boolean | null }>();
const emit = defineEmits<{ close: []; turn: [step: 1 | -1]; damaged: [] }>();

// The dialog, its margins and its first line.
const [besideWidth, besideHeight] = [56, 120];

const dialog = useTemplateRef("dialog");
const closing = useTemplateRef("closing");
const isReal = ref(false);
const url = ref("");
// The next picture takes the place of this one, so the dialog doesn't close and open its size while it is read.
const last = shallowRef(known ?? { width: 1, height: 1 });
const view = ref({ width: window.innerWidth, height: window.innerHeight });
// The size is the one of the server, because the browser can read another one in the picture.
const scale = computed(() => Math.min(1, Math.max(1, view.value.width - besideWidth) / last.value.width, Math.max(1, view.value.height - besideHeight) / last.value.height));
const size = computed(() => {
  const shown = isReal.value ? 1 : scale.value;
  return { width: `${last.value.width * shown}px`, height: `${last.value.height * shown}px` };
});

const free = () => URL.revokeObjectURL(url.value);
watch(() => picture, (shown) => {
  free();
  url.value = shown ? URL.createObjectURL(shown.blob) : "";
  if (shown) last.value = shown;
}, { immediate: true });
watch(() => alt, () => {
  isReal.value = false;
  if (known) last.value = known;
});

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
  <dialog ref="dialog" class="largePicture" aria-labelledby="name-of-picture" @close="emit('close')" @click="pressed" @keydown="turnByKey">
    <div class="pictureTop">
      <slot name="name" />
      <template v-if="isFirst !== null && isLast !== null">
        <button type="button" class="small" :aria-disabled="isFirst" @click="emit('turn', -1)">Previous</button>
        <button type="button" class="small" :aria-disabled="isLast" @click="emit('turn', 1)">Next</button>
      </template>
      <button v-if="scale < 1 && !hasProblem" type="button" class="small" :aria-pressed="isReal" :aria-disabled="!picture" @click="picture && (isReal = !isReal)">Real size</button>
      <slot name="actions" />
      <button ref="closing" type="button" class="round" aria-label="Close the picture" title="Close the picture" @click="dialog?.close()"><Icon name="close" /></button>
    </div>
    <slot v-if="hasProblem" name="problem" />
    <div v-else class="pictureBox" :tabindex="isReal ? 0 : -1" role="group" aria-label="Picture"><img v-if="url" :src="url" :alt="alt" :style="size" @error="emit('damaged')"><div v-else :style="size" /></div>
  </dialog>
</template>
