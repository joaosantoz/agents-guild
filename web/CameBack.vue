<script setup lang="ts">
import { atText } from "./list/time.ts";

const { at, now, canDiscard = false, isAnswer = false } = defineProps<{ readonly at: number; readonly now: number; readonly canDiscard?: boolean; readonly isAnswer?: boolean }>();
const emit = defineEmits<{ discard: [] }>();
</script>

<template>
  <p class="cameBack">Not {{ isAnswer ? "sent" : "saved" }} yet, only kept in this browser. You wrote it {{ atText(at, now) }}.<template v-if="canDiscard">{{ " " }}<button type="button" class="link" @click="emit('discard')">Discard</button></template></p>
</template>
