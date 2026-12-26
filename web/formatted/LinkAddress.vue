<script setup lang="ts">
import { ref, useTemplateRef } from "vue";
import InlineButton from "../InlineButton.vue";

const { short, whole } = defineProps<{ readonly short: string; readonly whole: string }>();
const isWhole = ref(false);
const address = useTemplateRef("address");

// The button leaves, so the keyboard goes on from the address.
function showWhole(): void {
  isWhole.value = true;
  address.value?.focus();
}
</script>

<template>
  <span ref="address" class="address" tabindex="-1">{{ isWhole ? whole : short }}</span><InlineButton v-if="!isWhole" class="more" aria-label="Show the whole address" @press="showWhole">…</InlineButton>
</template>
