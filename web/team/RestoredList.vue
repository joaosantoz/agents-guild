<script setup lang="ts">
import { onMounted, shallowRef, watch } from "vue";
import type { RestoredLineView, RestoreView } from "../../contract/restores.ts";
import type { Ask } from "../connection.ts";
import { createRestoredList, emptyList, restoredText, type RestoredList } from "./restored.ts";
import { unlessRefused } from "../refused.ts";

const { restore, ask, teamState } = defineProps<{ readonly restore: RestoreView; readonly now: number; readonly ask: Ask; readonly teamState: string }>();
const emit = defineEmits<{ send: [line: RestoredLineView] }>();

const list = shallowRef<RestoredList>(emptyList);
const actions = createRestoredList(ask, restore.id, (next) => (list.value = next));
onMounted(actions.more);
watch(() => teamState, actions.refresh);
</script>

<template>
  <div class="queue">
    <ul aria-label="Messages of this copy">
      <li v-for="{ line, shown } in list.messages.map((line) => ({ line, shown: restoredText(line, now) }))" :key="line.delivery" class="delivery">
        <div class="what">
          <p class="details">{{ shown.title }}</p>
          <p class="text">{{ line.text }}</p>
          <p v-for="note in shown.notes" :key="note" class="details">{{ note }}</p>
        </div>
        <div class="state">
          <p class="situation" :class="shown.tone">{{ shown.state }}</p>
          <button v-if="line.cannotSendBecause === null" type="button" :aria-label="`Send the restored message ${line.delivery} to ${line.bot} again`" @click="emit('send', line)">Send again…</button>
        </div>
      </li>
    </ul>
  </div>
  <p v-if="unlessRefused(list.problem)" class="problem" role="alert">{{ list.problem }}</p>
  <button v-if="list.hasMore" type="button" @click="actions.more">{{ list.problem ? "Try again" : "Show more" }}</button>
</template>
