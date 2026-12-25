<script setup lang="ts">
import { computed } from "vue";
import { elsewhereOf, type Marks, optionText } from "./marks.ts";

type Marked = { readonly id: number; readonly name: string } & Marks;

const { projects, chosen } = defineProps<{ readonly projects: readonly Marked[]; readonly chosen: number | null }>();
const emit = defineEmits<{ choose: [project: number] }>();

const elsewhere = computed(() => elsewhereOf(projects.filter(({ id }) => id !== chosen)));
</script>

<template>
  <select :value="chosen" aria-label="Project" :aria-describedby="elsewhere ? 'elsewhere' : undefined" @change="emit('choose', Number(($event.target as HTMLSelectElement).value))">
    <option v-for="project in projects" :key="project.id" :value="project.id">{{ project.id === chosen ? project.name : optionText(project.name, project) }}</option>
  </select>
  <p v-if="elsewhere" id="elsewhere" class="details elsewhere">
    <span class="where">{{ elsewhere.where }}:</span>
    {{ " " }}
    <span class="marks"><span v-if="elsewhere.waits" class="needsYou">{{ elsewhere.waits }}</span><template v-if="elsewhere.waits && elsewhere.hasNew">, </template><span v-if="elsewhere.hasNew" class="attention">new</span></span>
  </p>
</template>
