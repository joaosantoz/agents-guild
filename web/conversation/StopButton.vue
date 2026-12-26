<script setup lang="ts">
import { onBeforeUnmount, useTemplateRef } from "vue";
import { holdEnter } from "../hold-enter.ts";

// One button for each turn, so a click that began on a turn never ends on the next one.
const { isShown, isLocked } = defineProps<{ readonly name: string; readonly isShown: boolean; readonly isLocked: boolean }>();
const emit = defineEmits<{ press: []; toField: [] }>();

const button = useTemplateRef("button");

// The focus stays on the button while it can't be pressed, so it isn't disabled. The second click of a double one has 2 in its detail.
function press({ detail }: MouseEvent): void {
  if (isShown && !isLocked && detail < 2) emit("press");
}

onBeforeUnmount(() => document.activeElement === button.value && emit("toField"));
</script>

<template>
  <button ref="button" type="button" class="small stopTurn" :class="{ isKept: !isShown }" :aria-label="`Stop ${name}`" :aria-disabled="isLocked || undefined" @keydown="holdEnter" @click="press">Stop</button>
</template>
