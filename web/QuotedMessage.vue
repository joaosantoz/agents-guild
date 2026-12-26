<script setup lang="ts">
import type { ShownQuote } from "../contract/quotes.ts";
import { lineOf } from "./images/shown.ts";
import { replyingTo } from "./quote.ts";

const { quote } = defineProps<{ readonly quote: ShownQuote }>();
const emit = defineEmits<{ open: [quote: ShownQuote] }>();
</script>

<template>
  <button type="button" class="details quoteLine quoted" title="Show the original message" @click="emit('open', quote)"><span class="who">{{ replyingTo(quote) }}</span>: {{ lineOf(quote.images ?? 0, quote.start) }}</button>
</template>
