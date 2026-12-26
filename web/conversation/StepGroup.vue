<script setup lang="ts">
import { computed, ref, shallowRef, useTemplateRef } from "vue";
import Icon from "../Icon.vue";
import OpenedStep from "./OpenedStep.vue";
import { redrawIn } from "./step-place.ts";
import { lineOfStep, type ReadStep, stateOfStep, type Step, type StepRead } from "./steps.ts";

const { steps, running } = defineProps<{ readonly steps: readonly Step[]; readonly bot: number; readonly botName: string; readonly running: string | null; readonly read: ReadStep }>();

// The lines are made only when the group opens, and closing it forgets what was opened. A turn can have hundreds, so a line isn't a component.
const isOpen = ref(false);
// The first lines come at once, and the others in the next frame, in the place that is already theirs.
const firstLines = 60;
const lineHeight = 28;
const hasAll = ref(false);
const list = useTemplateRef("list");
const opened = shallowRef<ReadonlySet<string>>(new Set());
const known = shallowRef<ReadonlyMap<string, StepRead>>(new Map());
const lines = computed(() => (hasAll.value ? steps : steps.slice(0, firstLines)).map((step) => ({ step, line: lineOfStep(step), state: stateOfStep(known.value.get(step.id) ?? null, running === step.id, running !== null) })));

function toggleGroup(): void {
  isOpen.value = !isOpen.value;
  hasAll.value = false;
  if (isOpen.value && steps.length > firstLines) requestAnimationFrame(() => setTimeout(() => (hasAll.value = isOpen.value)));
  else hasAll.value = isOpen.value;
  opened.value = new Set();
  known.value = new Map();
}

function toggle({ id }: Step, index: number): void {
  const others = [...opened.value].filter((one) => one !== id);
  const row = list.value?.children[index];
  void redrawIn(row instanceof HTMLElement ? row : null, () => (opened.value = new Set(opened.value.has(id) ? others : [...others, id])));
}

function keep(id: string, read: StepRead | null): void {
  const others = [...known.value].filter(([one]) => one !== id);
  known.value = new Map(read ? [...others, [id, read]] : others);
}
</script>

<template>
  <details class="entry steps" :open="isOpen">
    <summary @click.prevent="toggleGroup"><Icon name="terminal" /><span>{{ steps.length === 1 ? "1 step" : `${steps.length} steps` }}</span><Icon name="forward" /></summary>
    <ul v-if="isOpen" ref="list" role="list" :style="{ minHeight: `${steps.length * lineHeight}px` }">
      <li v-for="({ step, line, state }, index) in lines" :key="step.id" :class="{ isOpen: opened.has(step.id) }">
        <component :is="step.doing ? 'button' : 'div'" :type="step.doing ? 'button' : undefined" class="stepLine" :aria-expanded="step.doing ? opened.has(step.id) : undefined" :title="step.title" @click="step.doing && toggle(step, index)">
          <span v-if="line.kind" class="stepKind">{{ line.kind }}</span>{{ " " }}
          <span class="stepWhat" :class="{ isCode: line.isCode }">{{ line.what }}</span>
          <span v-if="line.folder" class="stepFolder"><span class="hidden"> in </span><bdi>{{ line.folder }}</bdi></span>
          <span v-if="state" class="stepState" :class="{ isFailed: state === 'Failed' }"><span class="hidden">, </span>{{ state }}</span>
        </component>
        <OpenedStep v-if="opened.has(step.id)" :step="step" :line="line" :got="known.get(step.id) ?? null" :bot="bot" :bot-name="botName" :running="running" :read="read" @got="(next) => keep(step.id, next)" />
      </li>
    </ul>
  </details>
</template>
