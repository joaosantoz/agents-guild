<script setup lang="ts">
import { computed, nextTick, onMounted, useTemplateRef } from "vue";
import type { TeamView } from "../../contract/team.ts";
import { changeTheme, themeChoice } from "../bots/stage.ts";
import BrowsersPart from "../browsers/BrowsersPart.vue";
import type { BrowsersModel, BrowsersState } from "../browsers/model.ts";
import type { Ask } from "../connection.ts";
import Icon from "../Icon.vue";
import { closeAtOnce } from "../team/close-at-once.ts";
import DuringWorkRow from "./DuringWorkRow.vue";
import { forWhomText, type Part, partAfter, partNames, partsFor, withMessageChoice } from "./parts.ts";
import { themeChoices, themeNames } from "./theme.ts";

const { projects, hasBrowsers } = defineProps<{ readonly projects: TeamView["projects"]; readonly hasBrowsers: boolean; readonly browsers: BrowsersState; readonly browsersModel: BrowsersModel; readonly now: number; readonly isConnected: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ close: [] }>();
const wanted = defineModel<Part>("part", { required: true });

const dialog = useTemplateRef("dialog");
const closing = useTemplateRef("closing");
const parts = computed(() => partsFor(projects, hasBrowsers));
const part = computed(() => (parts.value.includes(wanted.value) ? wanted.value : "appearance"));
const ofMessages = computed(() => withMessageChoice(projects));

async function choose(event: KeyboardEvent): Promise<void> {
  const next = partAfter(parts.value, part.value, event.key);
  if (next === null || event.altKey || event.ctrlKey || event.metaKey) return;
  event.preventDefault();
  wanted.value = next;
  await nextTick();
  dialog.value?.querySelector<HTMLElement>("[aria-selected=true]")?.focus();
}

// A press that began inside never closes the window.
let beganOutside = false;
const isOutside = ({ target, clientX, clientY }: MouseEvent): boolean => {
  const around = dialog.value?.getBoundingClientRect();
  return target === dialog.value && around !== undefined && (clientX < around.left || clientX > around.right || clientY < around.top || clientY > around.bottom);
};
function release(event: MouseEvent): void {
  if (beganOutside && isOutside(event)) closeAtOnce(dialog.value);
  beganOutside = false;
}

onMounted(() => {
  dialog.value?.showModal();
  dialog.value?.querySelector<HTMLElement>("[aria-selected=true]")?.focus();
});
</script>

<template>
  <dialog ref="dialog" class="settings" aria-labelledby="settings-title" @pointerdown="beganOutside = isOutside($event)" @click="release" @cancel.prevent="closeAtOnce(dialog)" @close="emit('close')">
    <div class="settingParts">
      <h2 id="settings-title">Settings</h2>
      <div role="tablist" aria-labelledby="settings-title" @keydown="choose">
        <button v-for="one in parts" :id="`settings-${one}`" :key="one" type="button" role="tab" :aria-selected="one === part" aria-controls="settings-part" :tabindex="one === part ? 0 : -1" @click="wanted = one">{{ partNames[one] }}</button>
      </div>
    </div>
    <div id="settings-part" class="settingPart" role="tabpanel" :aria-labelledby="`settings-${part}`">
      <h3>{{ partNames[part] }}</h3>
      <template v-if="part === 'appearance'">
        <p class="details">Only in this browser.</p>
        <div class="settingRow">
          <b id="settings-theme">Theme</b>
          <div class="oneOf" role="radiogroup" aria-labelledby="settings-theme">
            <label v-for="choice in themeChoices" :key="choice"><input type="radio" name="theme" :value="choice" :checked="choice === themeChoice" @change="changeTheme(choice)" />{{ themeNames[choice] }}</label>
          </div>
        </div>
      </template>
      <template v-else-if="part === 'messages'">
        <p class="details">{{ forWhomText(ofMessages) }}</p>
        <DuringWorkRow v-for="project in ofMessages" :key="project.id" :project="project.id" :name="project.name" :has-name="ofMessages.length > 1" :is-on="project.sendsDuringWork ?? false" :is-connected="isConnected" :ask="ask" />
      </template>
      <template v-else>
        <p class="details">Where the app opens without asking for the address again.</p>
        <BrowsersPart :state="browsers" :model="browsersModel" :is-connected="isConnected" :now="now" @lost="closing?.focus()" />
      </template>
    </div>
    <button ref="closing" type="button" class="round" aria-label="Close" title="Close" @click="closeAtOnce(dialog)"><Icon name="close" /></button>
  </dialog>
</template>
