<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useTemplateRef } from "vue";
import { watchWidth } from "./wide.ts";

// A stop of the keyboard only while there is something to scroll.
const { label } = defineProps<{ readonly label: string }>();
const box = useTemplateRef("box");
const canScroll = ref(false);
let stop: (() => void) | undefined;

onMounted(() => {
  if (box.value) stop = watchWidth(box.value, (isWide) => (canScroll.value = isWide));
});
onBeforeUnmount(() => stop?.());
</script>

<template>
  <div ref="box" :tabindex="canScroll ? 0 : undefined" :role="canScroll ? 'group' : undefined" :aria-label="canScroll ? label : undefined"><slot /></div>
</template>
