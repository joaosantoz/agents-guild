<script setup lang="ts">
import { ref } from "vue";
import type { Action, Place, ShownLine } from "./lines.ts";

defineProps<{ readonly line: ShownLine; readonly refusal: string | null; readonly isWithoutFolder: boolean; readonly isSending: boolean; readonly canOpen: boolean; readonly isAnswering?: boolean }>();
const emit = defineEmits<{ act: [action: Action]; open: [place: Place]; answer: [bot: number]; changeFolder: []; seeQuestion: [asked: NonNullable<ShownLine["asked"]>] }>();
const pressed = ref("");

function act(action: Action): void {
  pressed.value = action.text;
  emit("act", action);
}
</script>

<template>
  <li class="row" :class="{ isWide: line.isWide }" tabindex="-1" :data-line="line.key">
    <div class="what">
      <p class="title">{{ line.bot }}</p>
      <p class="details">{{ line.details }}</p>
      <p v-if="line.text && !isAnswering" class="text" :class="{ short: line.question !== undefined, lastWords: line.areLastWords }">{{ line.text }}</p>
      <p v-for="note in line.notes" :key="note" class="details">{{ note }}</p>
      <p v-if="refusal" class="problem" role="alert">{{ refusal }}<template v-if="isWithoutFolder">{{ " " }}<button type="button" class="link" @click="emit('changeFolder')">Change folder…</button></template></p>
    </div>
    <div class="state">
      <p class="situation" :class="line.tone">{{ line.state }}</p>
      <div class="actions">
        <button v-if="line.question !== undefined" type="button" :aria-expanded="isAnswering" :aria-label="`${isAnswering ? 'Close' : line.placeText}: ${line.bot}`" @click="emit('answer', line.question)">{{ isAnswering ? "Close" : line.placeText }}</button>
        <button v-else-if="line.place && canOpen" type="button" :aria-label="`${line.placeText}: ${line.bot}`" @click="emit('open', line.place)">{{ line.placeText }}</button>
        <button v-if="line.asked" type="button" :aria-label="`Conversation: ${line.bot}`" @click="emit('seeQuestion', line.asked)">Conversation</button>
        <button v-for="action in line.actions" :key="action.text" type="button" :disabled="isSending" :aria-label="action.label" @click="act(action)">{{ action.done && isSending && pressed === action.text ? "Sending…" : action.text }}</button>
      </div>
    </div>
    <ul v-if="line.items.length" class="queue" :aria-label="`Messages to ${line.bot}`">
      <li v-for="item in line.items" :key="item.key" class="delivery">
        <div class="what">
          <p class="text">{{ item.text }}</p>
          <p class="details">{{ item.note }}</p>
        </div>
        <div class="actions">
          <button v-if="item.place" type="button" :aria-label="`${item.placeText}: ${item.text}`" @click="emit('open', item.place)">{{ item.placeText }}</button>
          <button v-for="action in item.actions" :key="action.text" type="button" :disabled="isSending" :aria-label="action.label" @click="emit('act', action)">{{ action.text }}</button>
        </div>
      </li>
    </ul>
    <slot />
  </li>
</template>
