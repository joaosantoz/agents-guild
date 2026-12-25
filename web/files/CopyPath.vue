<script setup lang="ts">
import { useCopying } from "../copying.ts";

const { path } = defineProps<{ readonly path: string }>();
const { result, copy } = useCopying();
</script>

<template>
  <button type="button" class="small" @click="copy(path)">{{ result ?? "Copy path" }}</button>
  <span class="hidden" role="status">{{ result }}</span>
</template>
