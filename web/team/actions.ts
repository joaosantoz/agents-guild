import { inject, type InjectionKey, provide, type Ref, ref, type ShallowRef, shallowRef, watchEffect } from "vue";
import type { OpenDelivery } from "../../contract/queue.ts";
import type { RestoredLineView } from "../../contract/restores.ts";
import type { BotView, LeftOverTerminal, OldTerminalView, TeamView } from "../../contract/team.ts";
import type { AgentRow } from "../agents/rows.ts";
import { removalNote } from "../board/permissions.ts";
import { boardRequests } from "../board/requests.ts";
import type { Ask } from "../connection.ts";
import { removedImagesText, spaceOf } from "../images/space.ts";
import { lastChoice } from "../last-choice.ts";
import { type AskedWork, askedWork } from "./background.ts";
import { missingCode } from "./folder/text.ts";
import { type OpenCards, openCardsOf } from "./open-cards.ts";
import { openOrders, type Refused, openTerminals, stillRefused } from "./refused.ts";
import type { Refusal, Sent } from "./requests.ts";

export type DeliveryQuestion = "cancel" | "sendAgain" | "giveUp";
export type Question =
  | { readonly kind: "turnOff" | "remove"; readonly bot: BotView }
  | { readonly kind: "close"; readonly terminal: LeftOverTerminal }
  | { readonly kind: "closeOld"; readonly bot: BotView; readonly terminal: OldTerminalView }
  | { readonly kind: DeliveryQuestion; readonly bot: BotView; readonly delivery: OpenDelivery }
  | { readonly kind: "sendRestored"; readonly line: RestoredLineView };

export type Around = { readonly ask: Ask; readonly team: () => TeamView | null; readonly rows: () => readonly AgentRow[]; readonly areAgentsLive: () => boolean };

export type TeamActions = {
  readonly question: Readonly<ShallowRef<Question | null>>;
  readonly work: Readonly<ShallowRef<AskedWork | null>>;
  readonly openCards: Readonly<ShallowRef<OpenCards | null>>;
  readonly startsNote: Readonly<Ref<string | null>>;
  // With its space, to come after another sentence.
  readonly imagesNote: Readonly<Ref<string>>;
  readonly isSending: Readonly<Ref<boolean>>;
  readonly refusalOf: (key: string) => Refusal | null;
  readonly send: (key: string, request: () => Promise<Sent<null>>) => Promise<void>;
  readonly show: (question: Question) => void;
  readonly askToRemove: (bot: BotView) => Promise<void>;
  readonly closeQuestion: () => void;
  // The folder that was missing is another one now.
  readonly forgetFolder: () => void;
};

const key: InjectionKey<TeamActions> = Symbol("the actions of the team");

export function keyOf(asked: Question): string {
  if (asked.kind === "close") return `terminal ${asked.terminal.address}`;
  if (asked.kind === "sendRestored") return `restored ${asked.line.delivery}`;
  if (asked.kind === "closeOld") return `old terminal ${asked.bot.id}`;
  return "delivery" in asked ? `delivery ${asked.delivery.id}` : `bot ${asked.bot.id}`;
}

// One request at a time, and one question open, for all the parts of the page that change the team.
export function provideTeamActions({ ask, team, rows, areAgentsLive }: Around): TeamActions {
  const question = shallowRef<Question | null>(null);
  const work = shallowRef<AskedWork | null>(null);
  const openCards = shallowRef<OpenCards | null>(null);
  const startsNote = ref<string | null>(null);
  const imagesNote = ref("");
  const isSending = ref(false);
  const refused = shallowRef<Refused | null>(null);

  async function send(name: string, request: () => Promise<Sent<null>>): Promise<void> {
    if (isSending.value) return;
    isSending.value = true;
    refused.value = null;
    const sent = await request();
    isSending.value = false;
    if (sent.kind === "refused") refused.value = { key: name, refusal: sent.refusal, wasOpen: false };
    if (sent.kind === "done") question.value = null;
  }

  function show(next: Question): void {
    refused.value = null;
    question.value = next;
    openCards.value = null;
    startsNote.value = null;
    imagesNote.value = "";
    // It stays as it was when the question opened, so the buttons never move under the mouse.
    work.value = next.kind === "turnOff" || next.kind === "remove" ? askedWork(next.bot, areAgentsLive(), Date.now()) : null;
  }

  // The question opens only after the answer, so the buttons never move under the mouse.
  async function askToRemove(bot: BotView): Promise<void> {
    const prefix = team()?.projects.find(({ id }) => id === bot.project)?.cardPrefix ?? "";
    const isLast = lastChoice.hold();
    const requests = boardRequests(ask);
    const [cards, permissions, space] = await Promise.all([openCardsOf(requests.list, bot, prefix), requests.permissions(bot.id), spaceOf(ask, { kind: "bot", id: bot.id })]);
    if (question.value || !isLast()) return;
    show({ kind: "remove", bot });
    openCards.value = cards;
    startsNote.value = removalNote(permissions);
    imagesNote.value = removedImagesText(space, "bot");
  }

  // The state can show that it is done before the lost answer arrives, so this also runs for each new refusal.
  watchEffect(() => {
    if (refused.value) refused.value = stillRefused(refused.value, openTerminals(rows(), team()?.bots ?? []), openOrders(team()?.bots ?? []), areAgentsLive());
  });

  const actions: TeamActions = {
    question,
    work,
    openCards,
    startsNote,
    imagesNote,
    isSending,
    refusalOf: (name) => (refused.value?.key === name ? refused.value.refusal : null),
    send,
    show,
    askToRemove,
    forgetFolder: () => {
      if (refused.value?.refusal.code === missingCode) refused.value = null;
    },
    closeQuestion: () => {
      question.value = null;
    },
  };
  provide(key, actions);
  return actions;
}

export function useTeamActions(): TeamActions {
  const actions = inject(key);
  if (!actions) throw new Error("the actions of the team are missing");
  return actions;
}
