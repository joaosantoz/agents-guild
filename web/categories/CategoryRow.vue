<script setup lang="ts">
import { computed, useTemplateRef } from "vue";
import type { BotView, CategoryChangeView, ProjectCategoriesView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import Icon from "../Icon.vue";
import MenuButton from "../list/MenuButton.vue";
import ChangeLine from "../team/ChangeLine.vue";
import { moveOf } from "../team/changes.ts";
import { noCategory } from "./groups.ts";
import { useCategories } from "./useCategories.ts";

const { bot, view, changes, now, isConnected, ask } = defineProps<{ readonly bot: BotView; readonly view: ProjectCategoriesView; readonly changes: readonly CategoryChangeView[]; readonly now: number; readonly isConnected: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ change: [] }>();

const all = "all";
const row = useTemplateRef("row");
const model = useCategories(ask, () => view);
const change = computed(() => moveOf(changes, bot.id, now));
const problem = computed(() => model.problem.value);
const shown = computed(() => model.shownOf(bot.id));
const chosen = computed(() => view.categories.find(({ id }) => id === shown.value) ?? null);
const items = computed(() => [...view.categories.map(({ id, name }) => ({ id, text: name })), { id: noCategory, text: "None" }, { id: all, text: "Change the categories…", isApart: true }]);

function choose(id: number | string): void {
  if (id === all) return emit("change");
  if (id !== (chosen.value?.id ?? noCategory)) void model.choose(bot.id, id === noCategory ? null : Number(id));
}
</script>

<template>
  <dl ref="row" class="part facts">
    <div class="modelRow categoryRow">
      <dt class="hidden">Category</dt>
      <dd>
        <MenuButton button-class="modelButton" :label="`Category of ${bot.name}: ${chosen?.name ?? 'none'}. Change…`" :items="items" :chosen="chosen?.id ?? noCategory" :is-locked="!isConnected || model.isSlow.value" @choose="choose"><span>Category</span><span class="used">{{ chosen?.name ?? "None" }}</span><Icon name="down" /></MenuButton>
        <p v-if="problem && problem.at !== 'undo'" class="problem" role="alert">{{ problem.text }}</p>
      </dd>
    </div>
  </dl>
  <ChangeLine :change="change" :of="`the category of ${bot.name}`" :problem="problem?.at === 'undo' ? problem.text : null" :is-locked="!isConnected || model.isSlow.value" :undo="model.undo" :next="() => row?.querySelector('button')" />
</template>
