<script setup lang="ts">
import type { FieldImages } from "./useImages.ts";

const { images } = defineProps<{ readonly images: FieldImages }>();
</script>

<template>
  <div v-if="images.problem.value" role="alert" class="problem">
    <span>{{ images.problem.value }}</span>
    <ul v-if="images.each.value.length" class="notAdded">
      <li v-for="(one, index) in images.each.value" :key="index">{{ one }}</li>
    </ul>
  </div>
  <p v-if="images.note.value" role="status" class="details">{{ images.note.value }}</p>
</template>
