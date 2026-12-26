<script setup lang="ts">
import { computed, useId } from "vue";
import type { BotClass, BotColor } from "../../contract/team.ts";
import BotPicture from "../list/BotPicture.vue";
import type { ProjectGroup } from "./choice.ts";
import { lookText, modelText, removedText } from "./text.ts";

const { projects } = defineProps<{ readonly projects: readonly ProjectGroup[]; readonly marked: ReadonlySet<string>; readonly isLocked: boolean }>();
const id = useId();
// A name can have any character, so the place of the card makes the id.
const places = computed(() => new Map(projects.flatMap(({ groups }) => groups.flatMap(({ cards }) => cards)).map(({ key }, place) => [key, place])));
const idOf = (key: string): string => `${id}-${places.value.get(key)}`;
const emit = defineEmits<{ mark: [key: string, isMarked: boolean] }>();
</script>

<template>
  <section v-for="project in projects" :key="project.name">
    <h3>{{ project.name }}<span v-if="project.newPrefix" class="quiet"> new project, its cards are {{ project.newPrefix }}-1, {{ project.newPrefix }}-2…</span></h3>
    <template v-for="{ category, isNew, cards } in project.groups" :key="category ?? ''">
      <h4 v-if="category !== null || project.groups.length > 1">{{ category ?? "No category" }}{{ isNew ? " · new category" : "" }}</h4>
      <div class="setupCards">
        <label v-for="{ key, values, stop, wasRemoved } in cards" :key="key" class="setupCard" :class="{ isStopped: stop, isOut: !marked.has(key) }">
          <input type="checkbox" :checked="marked.has(key)" :disabled="isLocked || stop !== null" :aria-label="`Create ${values.name}`" :aria-describedby="`${idOf(key)}-note ${idOf(key)}-folder`" @change="emit('mark', key, ($event.target as HTMLInputElement).checked)" />
          <BotPicture :bot="0" :size="72" :look="{ class: (values.class ?? 'apprentice') as BotClass, color: (values.color ?? 'stone') as BotColor }" />
          <strong>{{ values.name }}</strong>
          <p :class="{ quiet: !values.description }">{{ values.description || "No description" }}</p>
          <dl>
            <dt>Folder</dt><dd :id="`${idOf(key)}-folder`">{{ values.folder }}</dd>
            <dt>Agent</dt><dd>{{ values.agent }}</dd>
            <dt>Model</dt><dd>{{ modelText(values.model) }}</dd>
            <dt>Look</dt><dd>{{ lookText(values) }}</dd>
          </dl>
          <p v-if="stop ?? (wasRemoved ? removedText : null)" class="setupNote" :id="`${idOf(key)}-note`"><i aria-hidden="true">!</i><span>{{ stop ?? removedText }}</span></p>
        </label>
      </div>
    </template>
  </section>
</template>
