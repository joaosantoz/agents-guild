<script setup lang="ts">
import { computed } from "vue";
import type { BotView, ProjectCategoriesView } from "../../contract/team.ts";
import type { Ask } from "../connection.ts";
import Icon from "../Icon.vue";
import MenuButton from "../list/MenuButton.vue";
import { noCategory } from "./groups.ts";
import { useCategories } from "./useCategories.ts";

const { bot, view, isConnected, ask } = defineProps<{ readonly bot: BotView; readonly view: ProjectCategoriesView; readonly isConnected: boolean; readonly ask: Ask }>();
const emit = defineEmits<{ change: [] }>();

const all = "all";
const model = useCategories(ask, () => view);
const shown = computed(() => model.shownOf(bot.id));
const chosen = computed(() => view.categories.find(({ id }) => id === shown.value) ?? null);
const items = computed(() => [...view.categories.map(({ id, name }) => ({ id, text: name })), { id: noCategory, text: "None" }, { id: all, text: "Change the categories…", isApart: true }]);

function choose(id: number | string): void {
  if (id === all) return emit("change");
  if (id !== (chosen.value?.id ?? noCategory)) void model.choose(bot.id, id === noCategory ? null : Number(id));
}
</script>

<template>
  <dl class="part facts">
    <div class="modelRow categoryRow">
      <dt class="hidden">Category</dt>
      <dd>
        <MenuButton button-class="modelButton" :label="`Category of ${bot.name}: ${chosen?.name ?? 'none'}. Change…`" :items="items" :chosen="chosen?.id ?? noCategory" :is-locked="!isConnected || model.isSlow.value" @choose="choose"><span>Category</span><span class="used">{{ chosen?.name ?? "None" }}</span><Icon name="down" /></MenuButton>
        <p v-if="model.problem.value" class="problem" role="alert">{{ model.problem.value.text }}</p>
      </dd>
    </div>
  </dl>
</template>
