<script setup lang="ts">
import type { Quoted } from "./quote.ts";

const { quote, isFixed = false } = defineProps<{ readonly quote: Quoted; readonly isFixed?: boolean }>();
const emit = defineEmits<{ remove: [] }>();
</script>

<template>
  <div class="quoteLine">
    <p class="details">Replying to {{ quote.from }}: {{ quote.text }}</p>
    <button v-if="!isFixed" type="button" class="link" @click="emit('remove')">Remove the quote</button>
  </div>
</template>
