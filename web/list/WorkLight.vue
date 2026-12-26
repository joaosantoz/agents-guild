<script setup lang="ts">
import { isPageStill } from "../bots/stage.ts";

// Each bot breathes at another moment.
defineProps<{ readonly bot: number }>();
</script>

<template>
  <span class="workLight" :class="{ breathes: !isPageStill }" :style="{ animationDelay: `${-((bot * 0.37) % 2.6)}s` }" aria-hidden="true" />
</template>
