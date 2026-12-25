<script setup lang="ts">
import { ref, useTemplateRef } from "vue";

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
  <span ref="address" class="address" tabindex="-1">{{ isWhole ? whole : short }}</span><button v-if="!isWhole" type="button" class="more" aria-label="Show the whole address" @click="showWhole">…</button>
</template>
