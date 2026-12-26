<script setup lang="ts">
import { ref } from "vue";
import { atText } from "./list/time.ts";
import type { OtherPart } from "./other-texts.ts";

const { at, now, parts } = defineProps<{ readonly at: number; readonly now: number; readonly parts: readonly OtherPart[] }>();
const emit = defineEmits<{ discard: [] }>();

const isOpen = ref(false);
</script>

<template>
  <div class="otherTab">
    <p class="cameBack">Another tab kept a different text, written {{ atText(at, now) }}. <button type="button" class="link" @click="isOpen = !isOpen">{{ isOpen ? "Hide it" : "Show it" }}</button></p>
    <template v-if="isOpen">
      <div class="otherText" tabindex="0" role="group" aria-label="Text of another tab">
        <template v-for="{ name, text } in parts" :key="name ?? ''">
          <p v-if="name" class="otherName">{{ name }}</p>
          <p class="text">{{ text }}</p>
        </template>
      </div>
      <p class="cameBack"><button type="button" class="link" @click="emit('discard')">Discard</button></p>
    </template>
  </div>
</template>
