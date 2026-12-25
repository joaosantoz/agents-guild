<script setup lang="ts">
import { computed } from "vue";
import { useCopying } from "../copying.ts";
import ScrollBox from "./ScrollBox.vue";

const { language, text } = defineProps<{ readonly language: string; readonly text: string }>();

const isOneLine = computed(() => !text.includes("\n"));
const { result, copy } = useCopying();
</script>

<template>
  <div class="codeBlock" :class="{ isOneLine }">
    <span v-if="!isOneLine" class="language">{{ language }}</span>
    <ScrollBox class="code" label="Code"><pre><code>{{ text }}</code></pre></ScrollBox>
    <button type="button" class="copy" aria-label="Copy the code" @click="copy(text)">{{ result ?? "Copy" }}</button>
    <span class="hidden" role="status">{{ result }}</span>
  </div>
</template>
