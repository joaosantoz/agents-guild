<script setup lang="ts">
import Icon from "./Icon.vue";

defineProps<{ readonly isFar: boolean; readonly hasNewBelow: boolean }>();
const emit = defineEmits<{ toEnd: []; toField: [] }>();

function goToTheEnd(): void {
  emit("toEnd");
  emit("toField");
}
</script>

<template>
  <button v-if="hasNewBelow" type="button" class="newBelow" @click="emit('toEnd')">New text below</button>
  <!-- It stays in the page, so that it can come back in the middle of its fade. -->
  <button v-else type="button" class="round newBelow goToEnd" :hidden="!isFar" aria-label="Go to the end" title="Go to the end" @click="goToTheEnd"><Icon name="down" /></button>
</template>
