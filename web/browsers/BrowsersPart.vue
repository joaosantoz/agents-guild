<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from "vue";
import type { BrowserView } from "../../contract/browsers.ts";
import type { BrowsersModel, BrowsersState } from "./model.ts";
import { activeIn, askBefore, beforeText, changedText, emptyText, nameText, removedIn, removedText, usedText } from "./text.ts";

const { state, model, isConnected } = defineProps<{ readonly state: BrowsersState; readonly model: BrowsersModel; readonly isConnected: boolean; readonly now: number }>();
const emit = defineEmits<{ lost: [] }>();

const mostRemoved = 5;
const root = useTemplateRef("root");
// Not with "disabled", which takes the focus away: a Remove changes the address, and this page connects again.
const isBlocked = computed(() => state.doing !== null || !isConnected);
const active = computed(() => (state.view ? activeIn(state.view) : []));
const removed = computed(() => (state.view ? removedIn(state.view) : []));
const showsAll = ref(false);
const shownRemoved = computed(() => (showsAll.value ? removed.value : removed.value.slice(0, mostRemoved)));
// The one that asks before it is removed, in its own place.
const asking = ref<number | "all" | null>(null);
const didChange = ref(false);
const footText = computed(() => {
  if (didChange.value) return changedText;
  return active.value.length ? beforeText : "";
});

const buttonOf = (what: number | "all") => root.value?.querySelector<HTMLElement>(`[data-remove="${what}"]`) ?? null;

async function askFirst(what: number | "all"): Promise<void> {
  asking.value = what;
  await nextTick();
  root.value?.querySelector<HTMLElement>("[data-keep]")?.focus();
}

async function keep(what: number | "all"): Promise<void> {
  asking.value = null;
  await nextTick();
  buttonOf(what)?.focus();
}

function press({ id, isThis }: BrowserView): void {
  if (isThis) void askFirst(id);
  else void remove(id);
}

async function remove(what: number | "all"): Promise<void> {
  if (isBlocked.value) return;
  const at = active.value.findIndex(({ id }) => id === what);
  const isDone = await (what === "all" ? model.removeAll() : model.remove(what));
  if (isDone) didChange.value = true;
  asking.value = null;
  await nextTick();
  if (document.activeElement !== document.body) return;
  const next = isDone ? (active.value[at] ?? active.value.at(-1))?.id : what;
  const button = next === undefined ? null : buttonOf(next);
  if (button) button.focus();
  else emit("lost");
}

// The second click of a double click falls on the question, which came to the same place.
const confirm = ({ detail }: MouseEvent, what: number | "all"): void => void (detail < 2 && remove(what));

async function showMore(): Promise<void> {
  showsAll.value = true;
  await nextTick();
  root.value?.querySelectorAll<HTMLElement>(".browsersRemoved > li")[mostRemoved]?.focus();
}
</script>

<template>
  <div ref="root">
    <p v-if="state.problem" class="problem" role="alert">{{ state.problem }} <button type="button" class="link" @click="model.load()">Try again</button></p>
    <p v-if="active.length" class="details">{{ nameText }}</p>
    <p v-else-if="state.view" class="details">{{ emptyText }}</p>
    <ul v-if="active.length" class="browsers" aria-label="Remembered browsers">
      <li v-for="browser in active" :key="browser.id" class="settingRow">
        <div>
          <p class="browserName">{{ browser.name }}<span v-if="browser.isThis"> · This browser</span></p>
          <p class="browserTimes">{{ usedText(browser, now) }}</p>
        </div>
        <button v-if="asking !== browser.id" type="button" :data-remove="browser.id" :aria-disabled="isBlocked || undefined" :aria-label="`Remove ${browser.name}`" @click="press(browser)">{{ state.doing === browser.id ? "Removing…" : "Remove" }}</button>
        <div v-else class="browserQuestion" role="group" :aria-label="`Remove ${browser.name}`">
          <p>{{ askBefore({ askedBy: "browser", browsers: [] }) }}</p>
          <div class="actions">
            <button type="button" :aria-disabled="isBlocked || undefined" @click="confirm($event, browser.id)">{{ state.doing === browser.id ? "Removing…" : "Remove" }}</button>
            <button type="button" data-keep @click="keep(browser.id)">Keep</button>
          </div>
        </div>
        <p v-if="state.refused?.doing === browser.id" class="problem" role="alert">{{ state.refused.message }}</p>
      </li>
    </ul>
    <template v-if="removed.length">
      <h4 id="browsers-removed" class="browsersTitle">Removed</h4>
      <ul class="browsers browsersRemoved" aria-labelledby="browsers-removed">
        <li v-for="browser in shownRemoved" :key="browser.id" class="settingRow" tabindex="-1">
          <div>
            <p class="browserName">{{ browser.name }}</p>
            <p class="browserTimes">{{ removedText(browser, now) }}</p>
          </div>
        </li>
      </ul>
      <button v-if="shownRemoved.length < removed.length" type="button" class="link" @click="showMore">Show {{ removed.length - shownRemoved.length }} more</button>
    </template>
    <div v-if="state.view" class="browsersFoot">
      <p :class="didChange ? 'browsersChanged' : 'browserTimes'" role="status">{{ footText }}</p>
      <template v-if="active.length">
        <button v-if="asking !== 'all'" type="button" data-remove="all" :aria-disabled="isBlocked || undefined" @click="askFirst('all')">Remove all</button>
        <div v-else class="browserQuestion" role="group" aria-label="Remove all">
          <p>{{ askBefore(state.view) }}</p>
          <div class="actions">
            <button type="button" :aria-disabled="isBlocked || undefined" @click="confirm($event, 'all')">{{ state.doing === "all" ? "Removing…" : "Remove all" }}</button>
            <button type="button" data-keep @click="keep('all')">Keep</button>
          </div>
        </div>
        <p v-if="state.refused?.doing === 'all'" class="problem" role="alert">{{ state.refused.message }}</p>
      </template>
    </div>
  </div>
</template>
