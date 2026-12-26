<script setup lang="ts">
import { computed, useId } from "vue";
import type { LostTogether } from "../../../contract/bot-folder.ts";
import type { TeamView } from "../../../contract/team.ts";
import BotPicture from "../../list/BotPicture.vue";
import { isPossible } from "./change.ts";
import { otherText, togetherTitle } from "./text.ts";

const { others, team, marked } = defineProps<{ readonly others: LostTogether; readonly team: TeamView; readonly marked: ReadonlySet<number>; readonly isLocked: boolean }>();
const emit = defineEmits<{ mark: [marked: ReadonlySet<number>] }>();

const id = useId();
const possible = computed(() => others.bots.filter(isPossible).map(({ bot }) => bot));
const areAllMarked = computed(() => possible.value.every((bot) => marked.has(bot)));
const rows = computed(() => others.bots.map((one) => {
  const bot = team.bots.find((known) => known.id === one.bot);
  return { ...one, name: bot?.name ?? "A bot", project: team.projects.find((project) => project.id === bot?.project)?.name ?? "" };
}));

function mark(bot: number, isMarked: boolean): void {
  emit("mark", new Set(isMarked ? [...marked, bot] : [...marked].filter((one) => one !== bot)));
}
</script>

<template>
  <section class="otherFolders" :aria-labelledby="`${id}-title`">
    <div class="titleLine">
      <h3 :id="`${id}-title`">{{ togetherTitle(others.bots.length) }}</h3>
      <button v-if="others.bots.length > 2 && possible.length" type="button" class="link" :disabled="isLocked" @click="emit('mark', new Set(areAllMarked ? [] : possible))">{{ areAllMarked ? "Mark none" : "Mark all" }}</button>
    </div>
    <p>{{ others.from }} is now {{ others.to }}</p>
    <ul>
      <li v-for="row in rows" :key="row.bot">
        <label>
          <input type="checkbox" :checked="marked.has(row.bot)" :disabled="isLocked || row.problem !== null" :aria-label="`Change the folder of ${row.name}`" :aria-describedby="`${id}-${row.bot}`" @change="mark(row.bot, ($event.target as HTMLInputElement).checked)" />
          <BotPicture :bot="row.bot" :size="28" face="off" />
          <span><strong>{{ row.name }}</strong> <span class="details">· {{ row.project }}</span>
            <span :id="`${id}-${row.bot}`" class="about"><span class="path">{{ row.folder }}</span>{{ " " }}<span class="after" :class="{ problem: row.problem }">{{ otherText(row) }}</span></span>
          </span>
        </label>
      </li>
    </ul>
  </section>
</template>
