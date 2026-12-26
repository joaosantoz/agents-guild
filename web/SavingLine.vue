<script setup lang="ts">
import { lostText, type SavingStep } from "./saving.ts";

const { step, canTry } = defineProps<{ readonly step: SavingStep; readonly canTry: boolean }>();
const emit = defineEmits<{ again: []; toField: [] }>();

// The button leaves when it is pressed, so who is on it with the keyboard goes to the field.
function again(event: MouseEvent): void {
  const isOfKeyboard = (event.currentTarget as HTMLElement).matches(":focus-visible");
  emit("again");
  if (isOfKeyboard) emit("toField");
}
</script>

<template>
  <div class="savingLine">
    <p role="status" class="details">{{ step === "saving" ? "Saving…" : "" }}</p>
    <template v-if="step === 'lost'">
      <p role="alert" class="problem">{{ lostText }}</p>
      <button type="button" class="small" :disabled="!canTry" @click="again">Try again</button>
    </template>
  </div>
</template>
