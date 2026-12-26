<script setup lang="ts">
import { computed, reactive, ref, shallowRef, useTemplateRef, watch } from "vue";
import type { BaseAnswer, TaskOptions } from "../../contract/requests.ts";
import type { WorkspaceView } from "../../contract/state.ts";
import { elapsedText } from "../agents/rows.ts";
import type { Ask } from "../connection.ts";
import CameBack from "../CameBack.vue";
import FormOthers from "../FormOthers.vue";
import { useKeptForm } from "../kept-form.ts";
import { formTextIn, newTaskName } from "../kept-texts.ts";
import { createSender, type Attempt } from "./attempt.ts";
import { basePath, placeLabel, placesFor } from "./places.ts";

const { team, ask, workspaces, now } = defineProps<{ readonly team: string | null; readonly ask: Ask; readonly workspaces: readonly WorkspaceView[]; readonly now: number }>();
const emit = defineEmits<{ close: [] }>();

const options = shallowRef<TaskOptions | null>(null);
const optionsProblem = ref("");
const attempt = shallowRef<Attempt>({ kind: "writing" });
const base = shallowRef<BaseAnswer | string | null>(null);
const fields = reactive({ place: "", repository: "", baseReference: "", agent: "" });
const { texts, cameBackAt, wasTried, empty, end, begin } = useKeptForm(team, newTaskName, ["branch", "prompt"]);
const names = { branch: "New branch", prompt: "Prompt" };
const textsIn = (content: unknown) => formTextIn(content, Object.keys(names));
const branchField = useTemplateRef("branchField");

const sender = createSender(ask, () => crypto.randomUUID(), (next) => {
  attempt.value = next;
  if (next.kind === "started") return end();
  // A page that is opened again doesn't know how a sending ended.
  if (next.kind === "sending") wasTried.value = true;
  if (next.kind === "failed" || next.kind === "writing") wasTried.value = false;
});
const places = computed(() => (options.value ? placesFor(options.value, workspaces) : []));
const place = computed(() => places.value.find(({ name }) => name === fields.place) ?? null);
const isLocked = computed(() => attempt.value.kind !== "writing" && attempt.value.kind !== "failed");

async function loadOptions(): Promise<void> {
  const response = await ask("/api/tasks/options").catch(() => null);
  if (!response?.ok) {
    optionsProblem.value = "The server didn't send the options of the form. Close it and try again.";
    return;
  }
  const loaded: TaskOptions = await response.json();
  options.value = loaded;
  fields.repository = loaded.repositories[0]?.name ?? "";
  fields.agent = loaded.agents[0] ?? "";
}

async function showBase(isCurrent: () => boolean): Promise<void> {
  base.value = null;
  if (!place.value || !fields.repository || !fields.baseReference) return;
  const response = await ask(basePath(fields.repository, place.value.machine, fields.baseReference)).catch(() => null);
  const answer = await response?.json().catch(() => null);
  if (isCurrent()) base.value = response?.ok ? answer : (answer?.error?.message ?? "The base couldn't be checked.");
}

watch(places, ([first]) => (fields.place ||= first?.name ?? ""));
watch(() => fields.repository, (name) => (fields.baseReference = options.value?.repositories.find((repository) => repository.name === name)?.defaultBase ?? ""));
watch(() => [place.value?.name, fields.repository, fields.baseReference], (_new, _old, onCleanup) => {
  let isCurrent = true;
  onCleanup(() => (isCurrent = false));
  void showBase(() => isCurrent);
});

function send(): void {
  const { repository, baseReference, agent } = fields;
  void sender.send({ machine: place.value?.machine ?? null, repository, baseReference, branch: texts.branch, agent, prompt: texts.prompt });
}

function another(): void {
  if (attempt.value.kind === "started") empty();
  begin();
  sender.another();
}

function discard(): void {
  empty();
  branchField.value?.focus();
}

function cancel(): void {
  end();
  emit("close");
}

void loadOptions();
</script>

<template>
  <section>
    <h2>New task</h2>
    <p v-if="optionsProblem" class="empty">{{ optionsProblem }}</p>
    <p v-else-if="options && !options.repositories.length" class="empty">Add a repository to the configuration to start tasks.</p>
    <form v-else-if="options" @submit.prevent="send">
      <p v-if="cameBackAt !== null && !isLocked && wasTried" class="cameBack">This task was sent, and may have started. Look at Other terminals before you start it again. <button type="button" class="link" @click="discard">Discard</button></p>
      <CameBack v-else-if="cameBackAt !== null && !isLocked" :at="cameBackAt" :now="now" is-answer can-discard @discard="discard" />
      <FormOthers :team="team ?? ''" :place="newTaskName" :names="names" :own="texts" :texts-in="textsIn" :now="now" @discarded="branchField?.focus()" />
      <fieldset :disabled="isLocked">
        <label>
          {{ placeLabel(options) }}
          <select v-model="fields.place" required>
            <option v-for="{ name } in places" :key="name">{{ name }}</option>
          </select>
          <span v-if="!place" class="details">{{ fields.place ? `${fields.place} doesn't accept tasks now.` : "No workspace accepts tasks now." }}</span>
        </label>
        <label>
          Repository
          <select v-model="fields.repository" required>
            <option v-for="{ name } in options.repositories" :key="name">{{ name }}</option>
          </select>
        </label>
        <label>
          Base
          <input v-model.lazy.trim="fields.baseReference" required spellcheck="false" />
          <span class="details" role="status">
            <template v-if="typeof base === 'string'">{{ base }}</template>
            <template v-else-if="base">{{ base.commit.slice(0, 8) }}, committed {{ elapsedText(now - base.committedAtMilliseconds) }} ago. The app doesn't fetch.</template>
          </span>
        </label>
        <label>
          New branch
          <input ref="branchField" v-model.trim="texts.branch" required maxlength="200" spellcheck="false" autocapitalize="off" />
        </label>
        <label>
          Agent
          <select v-model="fields.agent" required>
            <option v-for="name in options.agents" :key="name">{{ name }}</option>
          </select>
        </label>
        <label class="wide">
          Prompt
          <textarea v-model="texts.prompt" required maxlength="20000" rows="6"></textarea>
        </label>
      </fieldset>
      <div v-if="attempt.kind !== 'writing'" role="status" class="notice">
        <p v-if="attempt.kind === 'sending'">Creating the worktree and starting the agent…</p>
        <p v-else-if="attempt.kind === 'started'">The agent started in {{ attempt.address }}.</p>
        <p v-else>{{ attempt.message }}</p>
        <p v-if="'worktreePath' in attempt && attempt.worktreePath">Worktree: <code>{{ attempt.worktreePath }}</code></p>
      </div>
      <div class="actions">
        <button v-if="!isLocked" type="submit" :disabled="!place">Start task</button>
        <button v-else-if="attempt.kind === 'unconfirmed' && attempt.canAskAgain" type="submit">Ask again</button>
        <button v-if="attempt.kind === 'started' || attempt.kind === 'unconfirmed'" type="button" @click="another">Write another task</button>
        <button type="button" :disabled="attempt.kind === 'sending'" @click="cancel">Cancel</button>
      </div>
    </form>
    <p v-else class="empty">Loading…</p>
  </section>
</template>
