<script setup lang="ts">
import { computed, nextTick, useTemplateRef, watch } from "vue";
import type { CardLabel } from "../../contract/board.ts";
import CardKey from "../board/CardKey.vue";
import Icon from "../Icon.vue";
import BotPicture from "../list/BotPicture.vue";
import { signLabel, type SignText } from "./signs.ts";

// `opens` begins when one of its messages has to be seen. After that, the user can close it.
const { text, opens, labels } = defineProps<{ readonly text: SignText; readonly opens: boolean; readonly labels?: ReadonlyMap<string, CardLabel> }>();
const emit = defineEmits<{ openCard: [label: CardLabel] }>();

const mostPictures = 3;
const button = useTemplateRef("button");
const isOpen = defineModel<boolean>("isOpen", { default: false });
// The card can be removed, or not read yet: then its key opens nothing.
const label = computed(() => (text.card && !text.card.isRemoved ? labels?.get(text.card.key) : undefined));
const isMany = computed(() => text.others.length >= mostPictures);
watch(() => opens, (isNow) => isNow && (isOpen.value = true), { immediate: true });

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
  <div v-if="text.card" class="entry sign ofCard">
    <button ref="button" type="button" :aria-expanded="isOpen" :aria-label="signLabel(text)" @click="toggle"></button>
    <span v-if="text.lead" aria-hidden="true">{{ text.lead }}</span>
    <span><CardKey v-if="label" :text="text.card.key" :label="label" @open="(card) => emit('openCard', card)" /><span aria-hidden="true"><template v-if="!label">{{ text.card.key }}</template>{{ text.card.after }}</span></span>
    <span v-if="text.card.title" class="signTitle" aria-hidden="true">{{ text.card.title }}</span>
    <strong v-for="problem in text.problems" :key="problem" aria-hidden="true">! {{ problem }}</strong>
    <span v-if="text.wait" aria-hidden="true">· {{ text.wait }}</span>
    <Icon name="forward" />
  </div>
  <button v-else ref="button" type="button" class="entry sign" :aria-expanded="isOpen" :aria-label="signLabel(text)" @click="toggle">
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
