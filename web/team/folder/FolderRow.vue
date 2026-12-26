<script setup lang="ts">
import { onUnmounted } from "vue";
import type { BotView } from "../../../contract/team.ts";
import Icon from "../../Icon.vue";
import { useFolderChanges } from "./asked.ts";
import { canChangeFolder, saysMissing } from "./text.ts";

defineProps<{ readonly bot: BotView }>();
const { done, ask, forget } = useFolderChanges();
onUnmounted(forget);
</script>

<template>
  <div v-if="canChangeFolder(bot)" class="modelRow">
    <dt class="hidden">Folder</dt>
    <dd><button id="folder-of-bot" type="button" class="modelButton" :aria-label="`Folder of ${bot.name}: ${bot.folder}. Change…`" @click="ask(bot.id, saysMissing(bot, null))"><span>Folder</span><span class="used">{{ bot.folder }}</span><Icon name="forward" /></button></dd>
    <dd class="folderNote" role="status">{{ done?.bot === bot.id ? done.text : "" }}</dd>
  </div>
  <div v-else class="folderRow">
    <dt>Folder</dt>
    <dd>{{ bot.folder }}</dd>
    <dd class="folderNote">Turn it off to change its folder.</dd>
  </div>
</template>
