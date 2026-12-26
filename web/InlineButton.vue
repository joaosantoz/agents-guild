<script setup lang="ts">
import { useTemplateRef } from "vue";

// A `button` breaks like a box in the middle of a text, and leaves the comma after it alone on the next line. So a mark inside a sentence is a `span`.
const emit = defineEmits<{ press: [element: HTMLElement] }>();
const root = useTemplateRef("root");
const mostMovedInClick = 4;
let pressedAt = { x: 0, y: 0 };

function press(): void {
  if (root.value) emit("press", root.value);
}

// Its text can be selected, and letting go of the mouse at the end of a selection is a click too.
function isSelected(): boolean {
  const selection = getSelection();
  return Boolean(root.value && selection && !selection.isCollapsed && selection.containsNode(root.value, true));
}

// A click made by a program or a screen reader has no detail, and the second one of a double click has 2.
function click({ detail, clientX, clientY }: MouseEvent): void {
  if (detail > 1) return;
  const isDrag = detail === 1 && Math.hypot(clientX - pressedAt.x, clientY - pressedAt.y) > mostMovedInClick;
  if (!isDrag || !isSelected()) press();
}

function pressKey(event: KeyboardEvent): void {
  if (event.key !== "Enter" && event.key !== " ") return;
  event.preventDefault();
  if (!event.repeat) press();
}
</script>

<template>
  <span ref="root" role="button" tabindex="0" class="inlineButton" @pointerdown="pressedAt = { x: $event.clientX, y: $event.clientY }" @click="click" @keydown="pressKey"><slot /></span>
</template>
