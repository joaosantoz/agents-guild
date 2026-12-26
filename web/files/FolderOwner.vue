<script setup lang="ts">
import BotPicture from "../list/BotPicture.vue";

// Whose folder an opened file is in, when it isn't the one of the bot that wrote the message.
defineProps<{ readonly bot: number | null; readonly text: string }>();
</script>

<template>
  <p class="folderOwner"><BotPicture v-if="bot !== null" :bot="bot" :size="20" />{{ text }}</p>
</template>
