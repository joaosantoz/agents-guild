<script setup lang="ts">
const { text, label } = defineProps<{ readonly text: string; readonly label: string }>();
</script>

<template>
  <p class="command" tabindex="0" role="group" :aria-label="label">{{ text }}</p>
</template>
