<script setup lang="ts">
import Icon from "../Icon.vue";

const emit = defineEmits<{ open: [] }>();
</script>

<template>
  <button type="button" class="round settingsButton" aria-haspopup="dialog" aria-label="Settings" title="Settings" @click="emit('open')"><Icon name="settings" /></button>
</template>
