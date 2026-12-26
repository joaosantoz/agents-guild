<script setup lang="ts">
import { atText } from "./list/time.ts";

// A text `isOfPage` is lost in a reload.
const { at, now, canDiscard = false, isAnswer = false, isChoice = false, isOfPage = false } = defineProps<{ readonly at: number; readonly now: number; readonly canDiscard?: boolean; readonly isAnswer?: boolean; readonly isChoice?: boolean; readonly isOfPage?: boolean }>();
const emit = defineEmits<{ discard: [] }>();
</script>

<template>
  <p class="cameBack">Not {{ isAnswer ? "sent" : "saved" }} yet{{ isOfPage ? "" : ", only kept in this browser" }}. You {{ isChoice ? "changed" : "wrote" }} it {{ atText(at, now) }}.<template v-if="canDiscard">{{ " " }}<button type="button" class="link" @click="emit('discard')">Discard</button></template></p>
</template>
