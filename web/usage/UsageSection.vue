<script setup lang="ts">
import { ref } from "vue";
import type { Ask } from "../connection.ts";
import ProjectUsage from "./ProjectUsage.vue";
import type { Period } from "./table.ts";

defineProps<{ readonly project: number | null; readonly mark: string | null; readonly isShown: boolean; readonly ask: Ask }>();

const period = ref<Period>("today");
</script>

<template>
  <section class="usage" aria-labelledby="usage-title">
    <header>
      <h2 id="usage-title">Usage</h2>
    </header>
    <KeepAlive>
      <ProjectUsage :key="project ?? 0" v-model:period="period" :project="project" :mark="mark" :is-shown="isShown" :ask="ask" />
    </KeepAlive>
  </section>
</template>
