<script setup lang="ts">
import { computed } from "vue";
import { pullRequestName } from "./pull-requests.ts";

const { link } = defineProps<{ readonly link: string }>();
const name = computed(() => pullRequestName(link));
</script>

<template>
  <a v-if="name.href" class="pullRequest" :href="name.href" :title="name.href" target="_blank" rel="noopener noreferrer">{{ name.text }}</a>
  <template v-else>{{ name.text }}</template>
</template>
