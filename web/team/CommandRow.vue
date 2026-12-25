<script setup lang="ts">
import { computed, ref } from "vue";
import type { BotView } from "../../contract/team.ts";
import { useCopying } from "../copying.ts";
import Icon from "../Icon.vue";
import { commandRow } from "./command.ts";

const { bot } = defineProps<{ readonly bot: BotView }>();

const isOpen = ref(false);
const row = computed(() => commandRow(bot));
const { result, copy } = useCopying();
</script>

<template>
  <div v-if="row" class="toldRow">
    <dt class="hidden">How it writes to the other bots</dt>
    <dd>
      <p v-if="!row.opened">{{ row.title }}</p>
      <template v-else>
        <button type="button" class="modelButton" :aria-expanded="isOpen" @click="isOpen = !isOpen">
          <span><span v-if="row.isDoubt" class="mark" aria-hidden="true">!</span>{{ row.title }}</span><Icon name="forward" />
        </button>
        <div v-if="isOpen" class="toldText">
          <p>{{ row.opened.before }}</p>
          <p class="told">{{ row.opened.text }}</p>
          <div v-if="row.opened.canCopy" class="actions">
            <button type="button" class="small" @click="copy(row.opened.text)">Copy</button>
            <span class="details" role="status">{{ result === "Not copied" ? "Not copied. Select the text." : result }}</span>
          </div>
        </div>
      </template>
    </dd>
  </div>
</template>
