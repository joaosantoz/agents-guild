<script setup lang="ts">
import { computed, onUnmounted, ref } from "vue";
import ScrollBox from "./ScrollBox.vue";

const { language, text } = defineProps<{ readonly language: string; readonly text: string }>();

const isOneLine = computed(() => !text.includes("\n"));
const result = ref<"Copied" | "Not copied" | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;

async function copy(): Promise<void> {
  clearTimeout(timer);
  try {
    await navigator.clipboard.writeText(text);
    result.value = "Copied";
  } catch {
    result.value = "Not copied";
  }
  timer = setTimeout(() => (result.value = null), 2000);
}

onUnmounted(() => clearTimeout(timer));
</script>

<template>
  <div class="codeBlock" :class="{ isOneLine }">
    <span v-if="!isOneLine" class="language">{{ language }}</span>
    <ScrollBox class="code" :label="language ? `Code, ${language}` : 'Code'"><pre><code>{{ text }}</code></pre></ScrollBox>
    <button type="button" class="copy" aria-label="Copy the code" @click="copy">{{ result ?? "Copy" }}</button>
    <span class="hidden" role="status">{{ result }}</span>
  </div>
</template>
