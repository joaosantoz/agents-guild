<script setup lang="ts">
import { shallowRef } from "vue";
import type { Ask } from "../connection.ts";
import { createChangesReader, type ChangesView } from "./changes.ts";

const { address, createdAtMilliseconds, ask } = defineProps<{ readonly address: string; readonly createdAtMilliseconds: number; readonly ask: Ask }>();

const view = shallowRef<ChangesView>({ kind: "reading" });
const read = createChangesReader(ask, address, createdAtMilliseconds, (next) => (view.value = next));
void read();
</script>

<template>
  <div class="changes">
    <div role="status">
      <p v-if="view.kind === 'reading'" class="empty">Reading the changes…</p>
      <p v-else-if="view.kind === 'message'" class="empty">{{ view.text }}</p>
      <template v-else>
        <ul>
          <li v-for="(file, index) in view.files" :key="index">
            <span class="path">{{ file.path }}</span>
            <span class="lines">{{ file.description }}</span>
          </li>
        </ul>
        <p v-if="view.leftOut" class="empty">{{ view.leftOut }}</p>
      </template>
    </div>
    <button type="button" :disabled="view.kind === 'reading'" @click="read()">Read again</button>
  </div>
</template>
