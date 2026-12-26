<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from "vue";
import { cardPlaces, cardPriorities, cardTypes, type CardLabel, type CardPlace, type CardChangeView, type CardPriority, type CardType, type EpicView, type RecordedApprovalView } from "../../contract/board.ts";
import type { QueueView } from "../../contract/queue.ts";
import type { RoomView } from "../../contract/rooms.ts";
import type { BotView } from "../../contract/team.ts";
import CameBack from "../CameBack.vue";
import CardOthers from "./CardOthers.vue";
import type { Ask } from "../connection.ts";
import { showConversationOf, showRoom, showThread } from "../conversation/chosen.ts";
import StillPicture from "../list/StillPicture.vue";
import FormattedText from "../formatted/FormattedText.vue";
import ConfirmDialog from "../team/ConfirmDialog.vue";
import CardStanding from "./CardStanding.vue";
import { useCardOthers } from "./card-others.ts";
import CheckSection from "./CheckSection.vue";
import type { Field } from "./draft.ts";
import { useGradual } from "./gradual.ts";
import { mentioned } from "./mentions.ts";
import MentionText from "./MentionText.vue";
import type { BoardModel, KeptField, Opened } from "./model.ts";
import { stepped } from "./moves.ts";
import NamedCards from "./NamedCards.vue";
import { appChecks, approvedText, notWaitingAnymore, placeOf, waitTexts } from "./recorded.ts";
import PullRequestLink from "./PullRequestLink.vue";
import RecordedTalk from "./RecordedTalk.vue";
import { isBeingSaved } from "../saving.ts";
import SavingLine from "../SavingLine.vue";
import { stampText } from "../list/time.ts";
import { choicesWith } from "../team/archived.ts";
import { changeAnchor, changeText, fieldNames, type Names, namesWith, placeNames, reasonOf, reviewerText } from "./text.ts";
import { waitedByText } from "./wait-list.ts";
import WaitsSection from "./WaitsSection.vue";
import { changeBotText, removalText, textsOfBot } from "./work.ts";
import WorkSection from "./WorkSection.vue";
import { unlessRefused } from "../refused.ts";

const { team, model, card, prefix, prefixes, bots, queue, isConnected, ask, epics, rooms, botName } = defineProps<{ readonly team: string; readonly model: BoardModel; readonly card: Opened; readonly prefix: string; readonly prefixes: readonly string[]; readonly bots: readonly BotView[]; readonly queue: QueueView; readonly isConnected: boolean; readonly ask: Ask; readonly epics: readonly EpicView[]; readonly rooms: readonly RoomView[]; readonly botName: Names }>();
const emit = defineEmits<{ openCard: [label: CardLabel] }>();

const nameIn = computed(() => namesWith(card.removedBots ?? [], botName));
const needsReading = computed(() => model.needsReading());
const hasChanges = computed(() => model.hasChanges());
const hasUnsavedText = computed(() => model.hasUnsavedText());
const botSelect = useTemplateRef("botSelect");
const checkSection = useTemplateRef("checkSection");
const nameOfBot = computed(() => bots.find(({ id }) => id === card.card.bot)?.name ?? null);
const isRemoving = ref(false);
const whyBotStays = computed(() => changeBotText(card.work));
const key = computed(() => `${prefix}-${card.number}`);
const isLocked = computed(() => card.isSending || card.isGone);
const isCommenting = computed(() => isBeingSaved(card.commentStep) && !card.isGone);
const commentField = useTemplateRef("commentField");
const reasonField = useTemplateRef("reasonField");
const titleField = useTemplateRef("titleField");
const detailsField = useTemplateRef("detailsField");
const doneWhenField = useTemplateRef("doneWhenField");
const labels = computed(() => model.labels.value);
const lines = computed(() => model.list.value?.lines ?? []);
const up = computed(() => stepped(lines.value, lines.value, card.number, "up"));
const down = computed(() => stepped(lines.value, lines.value, card.number, "down"));
const recorded = computed(() => card.card.approval?.recorded ?? null);
const waiting = computed(() => card.card.waitingApproval ?? null);
const inTexts = computed(() => mentioned([card.card.title, card.card.details, card.card.doneWhen], prefixes));
const named = computed(() => inTexts.value.flatMap((mention) => labels.value.get(mention) ?? []));
// A card that is done waits for nobody.
const pullRequests = computed(() => (card.card.place === "done" ? [] : (card.pullRequests ?? [])));
const allMentioned = computed(() => mentioned([...(card.conflicts ?? []).map((conflict) => `${prefix}-${conflict.card}`), ...inTexts.value, ...textsOfBot(card.work), ...card.history.flatMap(({ value, reason }) => [value ?? "", reason ?? ""]), ...[recorded.value, waiting.value].flatMap((one) => (one ? [one.words, one.question?.text ?? ""] : []))], prefixes));
const askedFor = computed(() => JSON.stringify(allMentioned.value));

// In a line about a run, its bot. In the others, who did it. The user and the app have no picture.
const botOf = ({ field, runBot, author }: CardChangeView): number | null => (field === "run" ? runBot : undefined) ?? (author.kind === "bot" ? author.bot : null);

// What the user wrote stays as it was written, as in a conversation.
const isOfBot = ({ author }: CardChangeView): boolean => author.kind === "bot";
const { formatted, formatAll } = useGradual(useTemplateRef("history"));
defineExpose({ formatAll });

function follow(label: CardLabel): void {
  emit("openCard", label);
}

watch(() => [askedFor.value, model.list.value] as const, () => void model.readLabels(allMentioned.value), { immediate: true });

const theirs = (name: Field) => ({ title: card.card.title, details: card.card.details, doneWhen: card.card.doneWhen, priority: card.card.priority, cardKind: card.card.kind })[name] ?? "";
// The button leaves with the text, so the focus goes to the field.
function discardReason(): void {
  model.writeReason("");
  reasonField.value?.focus();
}

function discardComment(): void {
  model.writeComment("");
  commentField.value?.focus();
}

const cameBackAt = (name: KeptField): number | null => (card.cameBack.includes(name) ? (card.writtenAt[name] ?? null) : null);
const others = useCardOthers(team, card);
const choicesCameBackAt = computed(() => Math.max(cameBackAt("priority") ?? 0, cameBackAt("cardKind") ?? 0));
const valueIn = (event: Event) => (event.target as HTMLInputElement | HTMLSelectElement).value;

function chosen(event: Event, onCard: string): string {
  const select = event.target as HTMLSelectElement;
  const { value } = select;
  select.value = onCard;
  return value;
}

function assign(event: Event): void {
  void model.act("assign", { bot: Number(chosen(event, String(card.card.bot ?? ""))) || null });
}

function putInEpic(event: Event): void {
  void model.act("epic", { epic: Number(chosen(event, String(card.card.epic ?? ""))) || null });
}

function move(event: Event): void {
  void model.act("move", { place: chosen(event, card.card.place) as CardPlace, before: null });
}

function fix(event: Event): void {
  (event.target as HTMLInputElement).checked = card.card.isFixed;
  void model.act("fix", { isFixed: !card.card.isFixed });
}

const approvalTitle = useTemplateRef("approvalTitle");
const saidApproval = ref("");
const isNotWaiting = ref(false);
const messageOf = (one: RecordedApprovalView) => placeOf(one, { bots, rooms });

function openMessage(one: RecordedApprovalView): void {
  const place = messageOf(one);
  if (!place) return;
  model.close();
  if (place.kind === "bot") showConversationOf(place.bot, { target: { delivery: null, what: "message", message: place.message } });
  else if (place.thread === null) showRoom(place.room, place.message);
  else showThread(place.room, place.thread, place.message, false);
}

async function sayApproval(): Promise<void> {
  saidApproval.value = approvedText(card.card.approval, nameIn.value);
  await nextTick();
  // Who went on to another field keeps the cursor there.
  const { activeElement } = document;
  if (activeElement && activeElement !== document.body && !activeElement.matches("dialog")) return;
  approvalTitle.value?.focus({ preventScroll: true });
}

// A button of the approval can come under the pointer, with other words above it. The first half second takes no click.
const shortestLook = 500;
let changedAt = 0;
let isPressed = false;
const takesNoClick = () => model.opened.value?.isSending || Date.now() - changedAt < shortestLook;

// It is said when the card shows it. The answer of the server alone doesn't bring the new card.
watch([() => (card.card.approval ? (recorded.value?.change ?? "other") : null), () => waiting.value?.change], ([approval], [before]) => {
  changedAt = Date.now();
  if (!isPressed || approval === before) return;
  isPressed = false;
  void sayApproval();
});

async function confirmApproval(change: number): Promise<void> {
  if (takesNoClick()) return;
  isNotWaiting.value = false;
  saidApproval.value = "";
  isPressed = true;
  const end = await model.confirmApproval(change);
  isNotWaiting.value = end === "notWaiting";
  if (end !== "done") isPressed = false;
}

function decide(decision: "approve" | "unapprove"): void {
  isNotWaiting.value = false;
  void model.decide(decision);
}

async function takeBack(): Promise<void> {
  if (takesNoClick()) return;
  isNotWaiting.value = false;
  saidApproval.value = "";
  isPressed = true;
  await model.decide("unapprove");
  isPressed = false;
}

function remove(): void {
  isRemoving.value = false;
  void model.act("remove");
}
</script>

<template>
  <p v-if="card.isGone" class="problem" role="alert">This card isn't on the board anymore. What you wrote is still here.</p>
  <template v-else>
    <p v-if="card.problem" class="problem" role="alert">{{ card.problem }}</p>
    <p v-if="unlessRefused(card.readProblem)" class="problem" role="alert">{{ card.readProblem }}</p>
  </template>
  <WorkSection :others="others" :model="model" :card="card" :prefix="prefix" :bot-name="nameIn" :bots="bots" :queue="queue" :is-connected="isConnected" :ask="ask" :prefixes="prefixes" :labels="labels" @open-card="follow" @choose-bot="botSelect?.focus()" @show-check="checkSection?.focusFirst()" />
  <CardStanding :pull-requests="pullRequests" :conflicts="card.conflicts ?? []" :prefix="prefix" :labels="labels" :bot-name="nameIn" @open-card="follow" />
  <form aria-label="Texts of the card" @submit.prevent="model.save()">
    <fieldset :disabled="isLocked">
      <label class="wide">
        {{ fieldNames.title }}
        <input ref="titleField" class="titleField" :value="card.draft.values.title" required maxlength="200" @input="model.write('title', valueIn($event))" />
      </label>
      <CameBack v-if="cameBackAt('title') !== null" :at="cameBackAt('title') ?? 0" :now="card.nowMilliseconds" />
      <CardOthers field="title" :others="others" :now="card.nowMilliseconds" @discarded="titleField?.focus()" />
      <label class="wide">
        {{ fieldNames.details }}
        <textarea ref="detailsField" :value="card.draft.values.details" rows="6" @input="model.write('details', valueIn($event))"></textarea>
      </label>
      <CameBack v-if="cameBackAt('details') !== null" :at="cameBackAt('details') ?? 0" :now="card.nowMilliseconds" />
      <CardOthers field="details" :others="others" :now="card.nowMilliseconds" @discarded="detailsField?.focus()" />
      <label class="wide">
        {{ fieldNames.doneWhen }}
        <textarea ref="doneWhenField" class="short" :value="card.draft.values.doneWhen" rows="3" @input="model.write('doneWhen', valueIn($event))"></textarea>
      </label>
      <CameBack v-if="cameBackAt('doneWhen') !== null" :at="cameBackAt('doneWhen') ?? 0" :now="card.nowMilliseconds" />
      <CardOthers field="doneWhen" :others="others" :now="card.nowMilliseconds" @discarded="doneWhenField?.focus()" />
      <label>
        {{ fieldNames.priority }}
        <select :value="card.draft.values.priority ?? ''" @change="model.write('priority', (valueIn($event) || null) as CardPriority | null)">
          <option value="">None</option>
          <option v-for="priority in cardPriorities" :key="priority">{{ priority }}</option>
        </select>
      </label>
      <label>
        {{ fieldNames.cardKind }}
        <select :value="card.draft.values.cardKind ?? ''" @change="model.write('cardKind', (valueIn($event) || null) as CardType | null)">
          <option value="">None</option>
          <option v-for="type in cardTypes" :key="type">{{ type }}</option>
        </select>
      </label>
      <CameBack v-if="choicesCameBackAt" :at="choicesCameBackAt" :now="card.nowMilliseconds" is-choice />
    </fieldset>
    <NamedCards v-if="named.length" :key="card.number" :cards="named" @open="follow" />
    <div v-for="name in card.draft.changedUnder" :key="name" class="theirs">
      <p v-if="theirs(name) === ''">{{ fieldNames[name] }} changed after you began to write. Now it is empty on the card.</p>
      <template v-else>
        <p>{{ fieldNames[name] }} changed after you began to write. Now on the card:</p>
        <p class="text">{{ theirs(name) }}</p>
      </template>
      <button type="button" @click="model.useTheirs(name)">Use this</button>
    </div>
    <div class="actions">
      <button v-if="hasChanges" type="button" :disabled="isLocked" @click="model.dropChanges()">Drop my changes</button>
      <button type="submit" :disabled="isLocked || !hasChanges">Save</button>
    </div>
  </form>
  <fieldset :disabled="isLocked">
    <label>
      Column
      <select :value="card.card.place" @change="move">
        <option v-for="place in cardPlaces" :key="place" :value="place">{{ placeNames[place] }}</option>
      </select>
    </label>
    <label>
      Bot
      <select ref="botSelect" aria-label="Bot" :value="card.card.bot ?? ''" :disabled="whyBotStays !== null" :aria-describedby="whyBotStays ? 'why-bot-stays' : undefined" @change="assign">
        <option value="">No bot</option>
        <option v-for="{ id, name } in choicesWith(bots, card.card.bot)" :key="id" :value="id">{{ name }}</option>
      </select>
      <span v-if="whyBotStays" id="why-bot-stays" class="details">{{ whyBotStays }}</span>
    </label>
    <label v-if="epics.length">
      Epic
      <select :value="card.card.epic ?? ''" @change="putInEpic">
        <option value="">No epic</option>
        <option v-for="{ id, name } in epics" :key="id" :value="id">{{ name }}</option>
      </select>
    </label>
    <div class="actions">
      <button type="button" :disabled="!up" @click="up && model.act('move', up)">Move up</button>
      <button type="button" :disabled="!down" @click="down && model.act('move', down)">Move down</button>
    </div>
    <label class="wide check">
      <input type="checkbox" :checked="card.card.isFixed" @change="fix" />
      Fixed in its place, where no bot can move it
    </label>
  </fieldset>
  <CheckSection ref="checkSection" :model="model" :card="card" :card-key="key" :bot-name="nameOfBot" />
  <WaitsSection :model="model" :card="card" :project="model.project.value ?? 0" :prefix="prefix" :bot-name="nameIn" @open="follow" />
  <section aria-label="Approval">
    <h3 ref="approvalTitle" tabindex="-1">Approval</h3>
    <p>{{ approvedText(card.card.approval, nameIn) }}</p>
    <p class="hidden" role="status">{{ saidApproval }}</p>
    <template v-if="card.card.approval">
      <template v-if="recorded">
        <RecordedTalk :key="recorded.change" :recorded="recorded" name="What you approved" :bot-name="nameIn" :now="card.nowMilliseconds" :prefixes="prefixes" :labels="labels" :can-open="messageOf(recorded) !== null" @open-card="follow" @open-message="openMessage(recorded)" />
        <p class="appChecks">{{ appChecks }}</p>
      </template>
      <details v-if="card.card.approval.changedSince.length">
        <summary>Changed after the approval</summary>
        <div v-for="change in card.card.approval.changedSince" :key="change.id">
          <p>{{ changeText(change, nameIn) }}</p>
          <p class="details">Before:</p>
          <p class="text">{{ change.previous || "(empty)" }}</p>
          <p class="details">After:</p>
          <p class="text">{{ change.value || "(empty)" }}</p>
        </div>
      </details>
      <div v-if="recorded" class="approvalActions">
        <button type="button" :disabled="isLocked" @click="takeBack">Take back</button>
      </div>
    </template>
    <div v-if="waiting" :class="['waitingApproval', { afterAnother: card.card.approval }]">
      <p class="situation">{{ nameIn(waiting.recordedBy) }} recorded that you approved this. It waits for you.</p>
      <p v-for="text in waitTexts(waiting.waitsBecause, key)" :key="text" class="why">{{ text }}</p>
      <RecordedTalk :key="waiting.change" :recorded="waiting" name="What waits for you" :bot-name="nameIn" :now="card.nowMilliseconds" :prefixes="prefixes" :labels="labels" :can-open="messageOf(waiting) !== null" @open-card="follow" @open-message="openMessage(waiting)" />
      <p class="appChecks">{{ appChecks }}</p>
      <div class="approvalActions">
        <button type="button" class="main" :disabled="isLocked || needsReading || hasUnsavedText" @click="confirmApproval(waiting.change)">Confirm</button>
      </div>
    </div>
    <p v-if="isNotWaiting" class="problem" role="alert">{{ notWaitingAnymore }}</p>
    <p v-if="needsReading" class="problem" role="status">The text changed while the card was open. <button type="button" @click="model.markRead()">I read it</button></p>
    <template v-else>
      <label>
        Reason (optional)
        <input ref="reasonField" :value="card.reason" :disabled="isLocked" @input="model.writeReason(valueIn($event))" />
      </label>
      <CameBack v-if="cameBackAt('reason') !== null" :at="cameBackAt('reason') ?? 0" :now="card.nowMilliseconds" can-discard @discard="discardReason" />
      <CardOthers field="reason" :others="others" :now="card.nowMilliseconds" @discarded="reasonField?.focus()" />
      <p v-if="hasUnsavedText" class="details">Save or drop your changes before you approve.</p>
      <div class="actions">
        <button type="button" :disabled="isLocked || hasUnsavedText" @click="decide('approve')">Approve</button>
        <button v-if="card.card.approval && !recorded" type="button" :disabled="isLocked" @click="decide('unapprove')">Take back the approval</button>
      </div>
    </template>
  </section>
  <section aria-label="History">
    <h3>History and comments</h3>
    <ol ref="history" class="history">
      <li v-for="(change, index) in card.history" :id="changeAnchor(change.source, change.id)" :key="changeAnchor(change.source, change.id)" :data-files-of="botOf(change) ?? card.card.bot ?? ''" tabindex="-1">
        <StillPicture v-if="botOf(change) !== null" :bot="botOf(change) ?? 0" :size="20" />
        <p>{{ changeText(change, nameIn) }} <template v-if="change.field === 'pull_request'"><PullRequestLink :link="change.previous ?? ''" />{{ `${reviewerText(change, nameIn)} ` }}</template><span class="details">{{ change.startedBy === undefined ? "" : "· " }}{{ stampText(change.createdAtMilliseconds, Date.now()) }}</span></p>
        <FormattedText v-if="change.field === 'comment' && isOfBot(change) && index < formatted" :text="change.value ?? ''" :prefixes="prefixes" :labels="labels" @open="follow" />
        <p v-else-if="change.field === 'comment'" class="text"><MentionText :text="change.value ?? ''" :prefixes="prefixes" :labels="labels" @open="follow" /></p>
        <div v-if="reasonOf(change) && isOfBot(change) && index < formatted" class="reasonOfBot">{{ reasonOf(change)?.isOfBot ? "" : "Reason: " }}<FormattedText :text="reasonOf(change)?.text ?? ''" :prefixes="prefixes" :labels="labels" @open="follow" /></div>
        <p v-else-if="reasonOf(change)" class="text">{{ reasonOf(change)?.isOfBot ? "" : "Reason: " }}<MentionText :text="reasonOf(change)?.text ?? ''" :prefixes="prefixes" :labels="labels" @open="follow" /></p>
      </li>
    </ol>
    <form aria-label="New comment" @submit.prevent="model.comment()">
      <label>
        Comment
        <textarea ref="commentField" class="short" :value="card.comment" :readonly="isCommenting" :disabled="isLocked && !isCommenting" rows="2" required @input="model.writeComment(valueIn($event))"></textarea>
      </label>
      <SavingLine :step="card.commentStep" :can-try="!isLocked && card.comment.trim() !== ''" @again="model.comment()" @to-field="commentField?.focus()" />
      <CameBack v-if="cameBackAt('comment') !== null && !isCommenting" :at="cameBackAt('comment') ?? 0" :now="card.nowMilliseconds" can-discard @discard="discardComment" />
      <CardOthers field="comment" :others="others" :now="card.nowMilliseconds" @discarded="commentField?.focus()" />
      <div class="actions">
        <button type="submit" :disabled="isLocked">Add comment</button>
        <button type="button" :disabled="isLocked" @click="isRemoving = true">Remove card…</button>
      </div>
    </form>
  </section>
  <ConfirmDialog
    v-if="isRemoving"
    :title="`Remove ${key}, ${card.card.title}?`"
    :warning="null"
    :text="['It leaves the board. Its history is kept.', removalText(card.work), waitedByText(card.startedWaitingForIt)].filter(Boolean).join(' ')"
    action="Remove"
    :refusal="null"
    :is-sending="card.isSending"
    @confirm="remove"
    @close="isRemoving = false"
  />
</template>
