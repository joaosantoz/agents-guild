<script setup lang="ts">
import { computed } from "vue";
import type { ShownFile } from "../../contract/attached-files.ts";
import FileName from "./FileName.vue";
import { kindText, sizeText } from "./piece.ts";

const { file } = defineProps<{ readonly file: ShownFile }>();

const details = computed(() => (file.isDeleted ? null : `${kindText(file.name, file.type)} · ${sizeText(file.bytes)}`));
</script>

<template>
  <li class="filePiece">
    <FileName :name="file.name" :is-deleted="file.isDeleted" />
    <p v-if="details" class="fileKind">{{ details }}</p>
  </li>
</template>
