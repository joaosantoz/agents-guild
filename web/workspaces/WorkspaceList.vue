<script setup lang="ts">
import type { WorkspaceView } from "../../contract/state.ts";
import { stateText } from "./text.ts";

defineProps<{ readonly workspaces: readonly WorkspaceView[] }>();
</script>

<template>
  <ul class="list">
    <li v-for="workspace in workspaces" :key="workspace.name" class="row">
      <div class="what">
        <p class="title" :title="workspace.name">{{ workspace.name }}</p>
        <p class="details">{{ workspace.template }}</p>
      </div>
      <div class="state">
        <p class="situation" :class="workspace.state">{{ stateText(workspace.state) }}</p>
        <p class="details">{{ workspace.acceptsTasks ? "Accepts tasks" : "Doesn't accept tasks" }}</p>
      </div>
    </li>
  </ul>
</template>
