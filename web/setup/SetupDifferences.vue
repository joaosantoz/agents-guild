<script setup lang="ts">
import { computed } from "vue";
import BotPicture from "../list/BotPicture.vue";
import type { ReadSetup } from "./choice.ts";
import { countText, differenceTexts, prefixTexts } from "./text.ts";

const { setup } = defineProps<{ readonly setup: ReadSetup }>();
const different = computed(() => setup.bots.flatMap((one) => (one.state === "different" ? [{ bot: one.bot, name: one.here.name, rows: differenceTexts(one) }] : [])));
const prefixes = computed(() => prefixTexts(setup.projects));
const onlyHere = computed(() => setup.bots.flatMap((one) => (one.state === "onlyHere" ? [one.here.name] : [])));
const canChange = computed(() => different.value.some(({ rows }) => rows.some(({ canUse }) => canUse)));
const title = computed(() => {
  const [bots, projects] = [different.value.length, prefixes.value.length];
  const parts = [...(bots ? [countText(bots, "bot")] : []), ...(projects ? [countText(projects, "project")] : [])];
  return `${parts.join(" and ")} ${bots + projects === 1 ? "is" : "are"} different here`;
});
</script>

<template>
  <details v-if="different.length || prefixes.length" class="setupPart">
    <summary>{{ title }}</summary>
    <p v-if="canChange" class="quiet">Nothing changes here. You change it in the profile of the bot.</p>
    <p v-for="text in prefixes" :key="text">{{ text }}</p>
    <div v-for="{ bot, name, rows } in different" :key="bot" class="setupDifference">
      <BotPicture :bot="bot" :size="26" />
      <table>
        <caption>{{ name }}</caption>
        <thead><tr><td></td><th scope="col">Here</th><th scope="col">In the file</th></tr></thead>
        <tbody>
          <tr v-for="row in rows" :key="row.field"><th scope="row">{{ row.field }}</th><td>{{ row.here }}</td><td>{{ row.inFile }}<span v-if="!row.canUse" class="quiet"> can't be changed here</span></td></tr>
        </tbody>
      </table>
    </div>
    <p v-if="onlyHere.length" class="quiet">Only here, and not in the file: {{ onlyHere.join(", ") }}.</p>
  </details>
  <p v-else-if="onlyHere.length" class="setupPart quiet">Only here, and not in the file: {{ onlyHere.join(", ") }}.</p>
</template>
