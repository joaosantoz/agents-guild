<script setup lang="ts">
const { name, state, isChosen, isCurrent } = defineProps<{ readonly name: string; readonly state: string; readonly text: string; readonly right: string; readonly rightSpoken: string; readonly isChosen: boolean; readonly isCurrent: boolean; readonly isBold: boolean; readonly isStrong: boolean; readonly isClosed: boolean }>();
const emit = defineEmits<{ open: [] }>();
</script>

<template>
  <button type="button" class="listRow" :class="{ isBold, isStrong }" :aria-current="isChosen && isCurrent ? 'true' : undefined" @click="emit('open')">
    <slot />
    <span class="words" :class="{ hidden: isClosed }">
      <span class="first"><span class="name">{{ name }}</span><span v-if="state" class="hidden">, {{ state }}</span><span v-if="right" class="right"><span aria-hidden="true">{{ right }}</span></span></span>
      <span class="second"><slot name="before" /><span class="cut" :aria-hidden="text.toLowerCase() === state ? 'true' : undefined">{{ text }}</span><span v-if="rightSpoken" class="hidden">, {{ rightSpoken }}</span></span>
    </span>
  </button>
</template>
