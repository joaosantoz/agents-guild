<script setup lang="ts">
import Icon from "../Icon.vue";
import type { Mark } from "./bot-row.ts";
import { colorOf } from "./color.ts";

const { bot, size, mark = null } = defineProps<{ readonly bot: number; readonly size: number; readonly mark?: Mark | null; readonly isOff?: boolean }>();
</script>

<template>
  <span class="picture" :class="{ isOff }" :style="{ '--size': `${size}px`, '--bot': colorOf(bot) }" aria-hidden="true">
    <svg viewBox="0 0 64 64">
      <circle class="body" cx="32" cy="36" r="22" />
      <ellipse cx="24" cy="36" rx="3.6" ry="5" />
      <ellipse cx="40" cy="36" rx="3.6" ry="5" />
    </svg>
    <span v-if="mark" class="mark" :class="mark"><Icon v-if="mark === 'new'" name="check" /><template v-else>{{ mark === "asks" ? "?" : "!" }}</template></span>
  </span>
</template>
