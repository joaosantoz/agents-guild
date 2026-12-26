<script setup lang="ts">
import { atText } from "./list/time.ts";

const { at, now, canDiscard = false } = defineProps<{ readonly at: number; readonly now: number; readonly canDiscard?: boolean }>();
const emit = defineEmits<{ discard: [] }>();
</script>

<template>
  <p class="cameBack">Not saved yet, only kept in this browser. You wrote it {{ atText(at, now) }}.<template v-if="canDiscard">{{ " " }}<button type="button" class="link" @click="emit('discard')">Discard</button></template></p>
</template>
