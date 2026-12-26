<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useTemplateRef, watch } from "vue";
import type { BotView, CategoryChangeView, CategoryView, ProjectCategoriesView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import Icon from "../Icon.vue";
import BotPicture from "../list/BotPicture.vue";
import { moved, noCategory } from "./groups.ts";
import { countText, goneText, noConnection, removalText } from "./text.ts";
import { useCategories } from "./useCategories.ts";
import ChangeLine from "../team/ChangeLine.vue";
import { changeOfCategories } from "../team/changes.ts";
import { closeAtOnce } from "../team/close-at-once.ts";

const { view, changes, now, project, bots, isFromBot, isConnected, ask } = defineProps<{ readonly view: ProjectCategoriesView; readonly changes: readonly CategoryChangeView[]; readonly now: number; readonly project: string; readonly bots: readonly BotView[]; readonly isFromBot: boolean; readonly isConnected: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ close: [] }>();

const dialog = useTemplateRef("dialog");
const model = useCategories(ask, () => view);
const change = computed(() => changeOfCategories(changes, view.project, now));
const field = useTemplateRef("field");
const added = ref("");
const status = ref("");
// The line that is being renamed or removed.
const open = ref<{ readonly id: number; readonly kind: "rename" | "remove" } | null>(null);
const renamed = ref("");
const isLocked = computed(() => !isConnected || model.isSlow.value);
// The problem of a category that was removed in another tab is below the field of a new one.
const problemPlace = computed(() => {
  const at = model.problem.value?.at ?? "";
  return at.startsWith("category ") && !view.categories.some(({ id }) => at === `category ${id}`) ? "new" : at;
});
const problemAt = (at: string) => (problemPlace.value === at ? (model.problem.value?.text ?? null) : null);

// Each control that receives the focus after a change has its name here.
async function focus(...names: readonly string[]): Promise<void> {
  await nextTick();
  const all = names.flatMap((name) => [...(dialog.value?.querySelectorAll<HTMLElement>(`[data-focus="${name}"]:enabled`) ?? [])]);
  all[0]?.focus();
}

// While a change is on its way the user can go on to the bots, and its answer never takes the focus from there.
function focusKeeper(): () => boolean {
  const from = document.activeElement;
  return () => [from, dialog.value, document.body].includes(document.activeElement);
}

onMounted(() => {
  dialog.value?.showModal();
  const [first] = view.categories;
  void focus(...(isFromBot && first ? [`rename ${first.id}`] : []), "new");
});

watch(() => view.categories, (categories) => {
  const id = open.value?.id;
  if (id === undefined || categories.some((one) => one.id === id)) return;
  if (open.value?.kind === "rename") model.problem.value = { at: "new", text: goneText };
  open.value = null;
  void focus("new");
});

async function add(): Promise<void> {
  if (!added.value.trim() || model.isBusy()) return;
  const isStill = focusKeeper();
  if (await model.create(added.value.trim())) added.value = "";
  if (isStill()) await focus("new");
}

async function move({ id, name }: CategoryView, step: -1 | 1): Promise<void> {
  const order = moved(view.categories, id, step);
  if (!order || model.isBusy()) return;
  const isStill = focusKeeper();
  const isDone = await model.order(id, order);
  if (isDone) status.value = `${name} is now ${order.indexOf(id) + 1} of ${order.length}.`;
  if (isStill()) await focus(...(step === -1 ? [`up ${id}`, `down ${id}`] : [`down ${id}`, `up ${id}`]));
}

function startRename({ id, name }: CategoryView): void {
  if (model.isBusy()) return;
  model.problem.value = null;
  open.value = { id, kind: "rename" };
  renamed.value = name;
  void focus("name");
}

function goBack(id: number): void {
  if (model.isBusy()) return;
  model.problem.value = null;
  open.value = null;
  void focus(`rename ${id}`);
}

async function rename({ id, name }: CategoryView): Promise<void> {
  if (!renamed.value.trim() || model.isBusy()) return;
  if (renamed.value.trim() === name) return goBack(id);
  const isStill = focusKeeper();
  const isDone = await model.rename(id, renamed.value.trim());
  if (isDone) open.value = null;
  if (isStill()) await focus(isDone ? `rename ${id}` : "name", "new");
}

async function remove({ id, bots: own }: CategoryView): Promise<void> {
  if (model.isBusy()) return;
  if (own.length && !(open.value?.id === id && open.value.kind === "remove")) {
    model.problem.value = null;
    open.value = { id, kind: "remove" };
    return focus("keep");
  }
  const isStill = focusKeeper();
  const isDone = await model.remove(id);
  if (open.value?.id === id) open.value = null;
  if (isStill()) await focus(isDone ? "new" : `rename ${id}`, "new");
}

const valueOf = (bot: number): string => String(model.shownOf(bot) ?? noCategory);

let lastSelect: HTMLSelectElement | null = null;
async function choose(bot: number, event: Event): Promise<void> {
  lastSelect = event.target as HTMLSelectElement;
  const category = Number(lastSelect.value);
  await model.choose(bot, category === noCategory ? null : category);
  await nextTick();
  if (document.activeElement === dialog.value || document.activeElement === document.body) lastSelect.focus();
}
</script>

<template>
  <dialog ref="dialog" class="categoriesDialog" aria-labelledby="categories-title" @cancel.prevent="closeAtOnce(dialog)" @close="emit('close')">
    <h2 id="categories-title">Categories of {{ project }}</h2>
    <p class="details">They only group the bots in the list. Nothing changes in the work of a bot.</p>
    <ChangeLine :change="change" of="the categories" :problem="problemAt('undo')" :is-locked="isLocked" :undo="model.undo" :next="() => field" />
    <ul v-if="view.categories.length" class="categories">
      <li v-for="(category, at) in view.categories" :key="category.id">
        <form v-if="open?.id === category.id && open.kind === 'rename'" class="renameCategory" @submit.prevent="rename(category)" @keydown.esc.prevent.stop="goBack(category.id)">
          <input v-model="renamed" data-focus="name" maxlength="40" :aria-label="`Name of ${category.name}`" :aria-invalid="problemAt(`category ${category.id}`) ? true : undefined" :disabled="isLocked" spellcheck="false" />
          <span class="inLine"><button type="submit" class="small" :disabled="isLocked">Save</button><button type="button" class="small" :disabled="model.isSlow.value" @click="goBack(category.id)">Cancel</button></span>
        </form>
        <template v-else-if="open?.id === category.id">
          <p class="category">{{ removalText(category) }}</p>
          <span class="inLine"><button type="button" class="small" :aria-label="`Remove ${category.name}`" :disabled="isLocked" @click="remove(category)">Remove</button><button type="button" class="small" data-focus="keep" :disabled="model.isSlow.value" @click="goBack(category.id)">Keep it</button></span>
        </template>
        <template v-else>
          <p class="category">{{ category.name }} <span class="details">· {{ countText(category) }}</span></p>
          <span class="inLine">
            <button type="button" class="round isUp" :data-focus="`up ${category.id}`" :aria-label="`Move ${category.name} up`" title="Up" :disabled="isLocked || at === 0" @click="move(category, -1)"><Icon name="down" /></button>
            <button type="button" class="round" :data-focus="`down ${category.id}`" :aria-label="`Move ${category.name} down`" title="Down" :disabled="isLocked || at === view.categories.length - 1" @click="move(category, 1)"><Icon name="down" /></button>
            <button type="button" class="small" :data-focus="`rename ${category.id}`" :aria-label="`Rename ${category.name}`" :disabled="isLocked" @click="startRename(category)">Rename</button>
            <button type="button" class="small" :aria-label="`Remove ${category.name}`" :disabled="isLocked" @click="remove(category)">{{ category.bots.length ? "Remove…" : "Remove" }}</button>
          </span>
        </template>
        <p v-if="problemAt(`category ${category.id}`)" class="problem" role="alert">{{ problemAt(`category ${category.id}`) }}</p>
      </li>
    </ul>
    <form class="newCategory" @submit.prevent="add">
      <input ref="field" v-model="added" data-focus="new" maxlength="40" aria-label="Name of a new category" placeholder="New category" :aria-invalid="problemAt('new') ? true : undefined" :disabled="isLocked" spellcheck="false" />
      <button type="submit" :disabled="isLocked">Add</button>
    </form>
    <p v-if="problemAt('new')" class="problem" role="alert">{{ problemAt("new") }}</p>
    <p class="hidden" role="status">{{ status }}</p>
    <template v-if="view.categories.length && bots.length">
      <h3 id="categories-bots">Bots</h3>
      <ul class="categories ofBots" aria-labelledby="categories-bots">
        <li v-for="bot in bots" :key="bot.id">
          <BotPicture :bot="bot.id" :size="26" />
          <label class="category" :for="`category-of-${bot.id}`">{{ bot.name }}</label>
          <select :id="`category-of-${bot.id}`" :value="valueOf(bot.id)" :disabled="isLocked" @change="choose(bot.id, $event)">
            <option v-for="{ id, name } in view.categories" :key="id" :value="String(id)">{{ name }}</option>
            <option :value="String(noCategory)">None</option>
          </select>
          <p v-if="problemAt(`bot ${bot.id}`)" class="problem" role="alert">{{ problemAt(`bot ${bot.id}`) }}</p>
        </li>
      </ul>
    </template>
    <p v-if="!isConnected" class="problem" role="status">{{ noConnection }}</p>
    <div class="actions"><button type="button" @click="closeAtOnce(dialog)">Done</button></div>
  </dialog>
</template>
