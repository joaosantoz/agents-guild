<script setup lang="ts">
import Icon from "../Icon.vue";
import AskedText from "./AskedText.vue";
import type { Past } from "./text.ts";

defineProps<{ readonly past: Past }>();
</script>

<template>
  <div class="answeredBox">
    <template v-for="(part, index) in past.parts" :key="index">
      <p class="was"><AskedText :text="part.question" /></p>
      <p v-for="(answer, at) in part.answers" :key="at" class="is"><span class="optionKey"><Icon name="check" /></span><AskedText :text="answer" /></p>
    </template>
    <p class="by">{{ past.by }}</p>
  </div>
</template>
