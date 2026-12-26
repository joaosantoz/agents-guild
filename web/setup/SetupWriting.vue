<script setup lang="ts">
import { ref } from "vue";
import type { SetupRequests } from "./requests.ts";
import { writtenText } from "./text.ts";

const { requests } = defineProps<{ readonly requests: SetupRequests; readonly isConnected: boolean }>();
const isWriting = ref(false);
const result = ref("");
const problem = ref("");

function download(text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  Object.assign(document.createElement("a"), { href: url, download: "team.json" }).click();
  // The browser reads the address after this turn.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

async function write(): Promise<void> {
  if (isWriting.value) return;
  isWriting.value = true;
  result.value = "";
  problem.value = "";
  const asked = await requests.write();
  isWriting.value = false;
  if (asked.kind === "refused") {
    problem.value = asked.refusal.message;
    return;
  }
  download(asked.answer.text);
  result.value = writtenText(asked.answer);
}
</script>

<template>
  <section class="setupPart">
    <h3>Write this team to a file</h3>
    <p class="quiet">It has the projects, the categories and the bots, and no conversation, card or permission. Names, descriptions and paths can be personal: read it before you put it in a public repository.</p>
    <div class="setupTools"><button type="button" class="small" :disabled="isWriting || !isConnected" @click="write">Download team.json</button></div>
    <p role="status">{{ result }}</p>
    <p v-if="problem" class="problem" role="alert">{{ problem }}</p>
  </section>
</template>
