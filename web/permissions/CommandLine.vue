<script setup lang="ts">
import type { Piece } from "./command-text.ts";

defineProps<{ readonly pieces: readonly Piece[] }>();
</script>

<template>
  <template v-for="(piece, index) in pieces" :key="index"><span v-if="piece.kind === 'text'" v-text="piece.text" /><span v-else-if="piece.kind === 'tab'" class="tabMark" v-text="piece.text" /><template v-else-if="piece.kind === 'endSpaces'"><span v-for="space in piece.text.length" :key="space" class="spaceMark" v-text="' '" /></template><span v-else-if="piece.kind === 'hidden'" class="hiddenMark" role="img" :aria-label="`hidden character ${piece.code}`">{{ piece.code }}</span><span v-else-if="piece.kind === 'lookalike'" class="lookalike" :title="piece.code" v-text="piece.text" /></template>
</template>
