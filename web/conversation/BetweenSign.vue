<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import Icon from "../Icon.vue";
import BotPicture from "../list/BotPicture.vue";
import { signLabel, type SignText } from "./signs.ts";

const { text, isFound } = defineProps<{ readonly text: SignText; readonly isFound: boolean }>();

const mostPictures = 3;
const button = useTemplateRef("button");
const isOpen = ref(false);
const isMany = computed(() => text.others.length >= mostPictures);
watch(() => isFound, (isNow) => isNow && (isOpen.value = true), { immediate: true });

// A conversation shorter than the window stands at its bottom and grows up, so the sign is taken back to its place.
async function toggle(): Promise<void> {
  const { value: element } = button;
  const topOf = () => element?.getBoundingClientRect().top ?? 0;
  const before = topOf();
  isOpen.value = !isOpen.value;
  await nextTick();
  const area = element?.closest(".entries");
  if (area) area.scrollTop += topOf() - before;
  // The conversation measures itself again, so a later change doesn't take it to the end.
  element?.dispatchEvent(new Event("toggle"));
}
</script>

<template>
  <button ref="button" type="button" class="entry sign" :aria-expanded="isOpen" :aria-label="signLabel(text)" @click="toggle">
    <span>{{ text.lead }}</span>
    <template v-if="isMany">
      <span class="signPictures"><BotPicture v-for="{ bot } in text.others.slice(0, mostPictures)" :key="bot" :bot="bot" :size="20" /></span>
      <span>{{ text.others.length }} bots</span>
    </template>
    <template v-for="({ bot, name }, index) in text.others" v-else :key="bot">
      <span v-if="index">and</span>
      <span class="signName"><BotPicture :bot="bot" :size="20" />{{ name }}</span>
    </template>
    <strong v-for="problem in text.problems" :key="problem">! {{ problem }}</strong>
    <span v-if="text.wait">· {{ text.wait }}</span>
    <Icon name="forward" />
  </button>
  <slot v-if="isOpen" />
</template>
