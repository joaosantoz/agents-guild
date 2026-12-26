import type { ArchiveAnswer, BotView, BotWaitingAnswer, BringBackAnswer } from "../../contract/team.ts";
import { atText, momentText } from "../list/time.ts";
import type { Refusal, Sent } from "./requests.ts";

type Cell<Value> = { value: Value };
export type Archivable = Pick<BotView, "id" | "project" | "name" | "state" | "archivedAtMilliseconds"> & { readonly lead: Pick<BotView["lead"], "bot"> };
export type ArchiveStep = "asking" | "turningOff" | "archiving";
// "waiting" is null when the server didn't say what waits.
export type ArchiveQuestion = { readonly bot: number; readonly waiting: BotWaitingAnswer | null; readonly step: ArchiveStep; readonly problem: string };
export type ArchiveNotice = { readonly bot: number; readonly name: string; readonly kind: "archived" | "back"; readonly text: string };
export type ShownCards = { readonly before: string; readonly keys: readonly string[]; readonly more: number; readonly after: string };

const pause = 100;
const longestTurnOff = 60_000;
const betweenTries = 500;
const longestTries = 10_000;
const shownCards = 5;
// A bot that was just turned off is still being read for some moments.
const passing: readonly string[] = ["bot_is_on", "still_closing", "message_being_sent", "turn_being_read"];

export const isArchived = ({ archivedAtMilliseconds }: Pick<Archivable, "archivedAtMilliseconds">): boolean => archivedAtMilliseconds !== undefined;
export const canArchive = ({ state, archivedAtMilliseconds }: Archivable): boolean => archivedAtMilliseconds === undefined && state.kind !== "removing" && state.kind !== "turningOff";

const listed = (names: readonly string[]): string => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const plural = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`;

export function cardsLine({ cards }: BotWaitingAnswer): ShownCards | null {
  if (!cards.length) return null;
  const isOne = cards.length === 1;
  const them = isOne ? "it" : "them";
  const stopped = cards.filter(({ hasOpenRun }) => hasOpenRun).length;
  const stop = stopped ? ` The open work on ${stopped === cards.length ? them : `${stopped} of them`} is cancelled.` : "";
  return {
    before: `${plural(cards.length, "open card stays", "open cards stay")} with it:`,
    keys: cards.slice(0, shownCards).map(({ key }) => key),
    more: Math.max(0, cards.length - shownCards),
    after: `Nobody works on ${them} until you give ${them} to another bot.${stop}`,
  };
}

// Only what applies has a line.
export function waitingLines(waiting: BotWaitingAnswer, led: readonly string[]): readonly string[] {
  const { messagesOfUser, otherMessages, questions, reminders } = waiting;
  return [
    ...(messagesOfUser ? [`${plural(messagesOfUser, "message from you waits", "messages from you wait")} for its return.`] : []),
    ...(otherMessages ? [`${plural(otherMessages, "message from another bot or from the app is", "messages from other bots or from the app are")} cancelled.`] : []),
    ...(questions ? [questions === 1 ? "Its question to you leaves the Inbox." : `Its ${questions} questions to you leave the Inbox.`] : []),
    ...(reminders ? [`${plural(reminders, "reminder is", "reminders are")} cancelled.`] : []),
    ...(led.length ? [`${listed(led)} ${led.length === 1 ? "answers" : "answer"} to you meanwhile.`] : []),
  ];
}

export const ledBy = (bot: number, bots: readonly Archivable[]): readonly string[] => bots.filter((one) => one.lead.bot === bot && !isArchived(one)).map(({ name }) => name);

export const archivedCount = (count: number): string => plural(count, "archived bot", "archived bots");
export const sinceText = (name: string, archivedAt: number, now: number): string => `${name} is archived since ${momentText(archivedAt, now)}.`;
export const archivedText = (archivedAt: number, now: number, openCards: number | null): string => `Archived ${momentText(archivedAt, now)}${openCards ? ` · ${plural(openCards, "open card", "open cards")}` : ""}`;
export const archivedAtText = (archivedAt: number, now: number): string => `Archived ${atText(archivedAt, now)}`;

export const lastArchivedFirst = <Bot extends Archivable>(bots: readonly Bot[]): readonly Bot[] => bots.filter(isArchived).toSorted((one, other) => (other.archivedAtMilliseconds ?? 0) - (one.archivedAtMilliseconds ?? 0));

const backText = (name: string, messages: number): string => `${name} is back, turned off.${messages ? ` ${plural(messages, "message waits", "messages wait")} for it.` : ""}`;

export type ArchivingOptions = {
  readonly bots: () => readonly Archivable[];
  readonly waitingOf: (bot: number) => Promise<BotWaitingAnswer | null>;
  readonly turnOff: (bot: number) => Promise<Sent<null>>;
  readonly archive: (bot: number) => Promise<Sent<ArchiveAnswer>>;
  readonly bringBack: (bot: number) => Promise<Sent<BringBackAnswer>>;
  // Holds the last choice of the user, and says later if it is still the last.
  readonly hold: () => () => boolean;
  readonly wait: (milliseconds: number) => Promise<void>;
  readonly now: () => number;
  readonly cells: {
    readonly question: Cell<ArchiveQuestion | null>;
    readonly notice: Cell<ArchiveNotice | null>;
    readonly returning: Cell<ReadonlySet<number>>;
    readonly failed: Cell<ReadonlyMap<number, string>>;
  };
};

const holds = ({ kind }: ArchiveNotice, bot: Archivable | null): boolean => bot !== null && (kind === "archived" ? isArchived(bot) : !isArchived(bot) && bot.state.kind === "off");

const safeText = "The server didn't answer. It is safe to try again.";
const problemOf = ({ code, message }: Refusal): string => (code === "no_answer" ? safeText : message);

// One question for a bot that is on or off: the page turns it off first, and then archives it.
export function createArchiving({ bots, waitingOf, turnOff, archive, bringBack, hold, wait, now, cells: { question, notice, returning, failed } }: ArchivingOptions) {
  const botAt = (id: number): Archivable | null => bots().find((bot) => bot.id === id) ?? null;
  const change = (next: Partial<ArchiveQuestion>): void => void (question.value &&= { ...question.value, ...next });

  async function ask(bot: number): Promise<void> {
    const isLast = hold();
    const waiting = await waitingOf(bot);
    const own = botAt(bot);
    if (question.value || !isLast() || !own || isArchived(own)) return;
    question.value = { bot, waiting, step: "asking", problem: "" };
  }

  // Says if the bot is off. The page knows it by the state, because the answer comes before its terminal closes.
  async function goOff(id: number): Promise<boolean> {
    const sent = await turnOff(id);
    if (sent.kind === "refused" && botAt(id)?.state.kind !== "off") {
      change({ step: "asking", problem: problemOf(sent.refusal) });
      return false;
    }
    const end = now() + longestTurnOff;
    let state = botAt(id)?.state.kind;
    let wasTurningOff = false;
    while (state !== undefined && state !== "off" && now() < end && !(wasTurningOff && state !== "turningOff")) {
      wasTurningOff ||= state === "turningOff";
      await wait(pause);
      state = botAt(id)?.state.kind;
    }
    if (state === undefined || state === "off") return true;
    change({ step: "asking", problem: "It didn't turn off, so it isn't archived." });
    return false;
  }

  // Trying again is safe: the server archives once.
  async function tryUntil(id: number, end: number): Promise<Sent<ArchiveAnswer>> {
    const sent = await archive(id);
    if (sent.kind === "done" || !passing.includes(sent.refusal.code) || now() >= end) return sent;
    await wait(betweenTries);
    return tryUntil(id, end);
  }

  // Null when the question changed or failed, and else the bot that is archived now.
  async function confirm(): Promise<number | null> {
    const asked = question.value;
    const bot = asked && botAt(asked.bot);
    if (!asked || !bot || asked.step !== "asking") return null;
    const isOn = bot.state.kind !== "off";
    change({ step: isOn ? "turningOff" : "archiving", problem: "" });
    const waiting = await waitingOf(bot.id);
    if (!question.value) return null;
    if (waiting && JSON.stringify(waiting) !== JSON.stringify(asked.waiting)) {
      change({ step: "asking", waiting, problem: asked.waiting ? "What waits for it changed. Look at it again." : "" });
      return null;
    }
    if (isOn && !(await goOff(bot.id))) return null;
    change({ step: "archiving" });
    const sent = await tryUntil(bot.id, now() + (isOn ? longestTries : 0));
    // The state can show that it was done before a lost answer ends.
    const isDone = sent.kind === "done" || botAt(bot.id)?.archivedAtMilliseconds !== undefined;
    if (!isDone && sent.kind === "refused") {
      const problem = problemOf(sent.refusal);
      change({ step: "asking", problem: isOn ? `${bot.name} is off, and not archived. ${problem}` : problem });
      return null;
    }
    question.value = null;
    notice.value = { bot: bot.id, name: bot.name, kind: "archived", text: `${bot.name} is archived.` };
    return bot.id;
  }

  async function comeBack(id: number): Promise<boolean> {
    if (returning.value.has(id)) return false;
    const name = botAt(id)?.name ?? "";
    returning.value = new Set([...returning.value, id]);
    failed.value = new Map([...failed.value].filter(([bot]) => bot !== id));
    const sent = await bringBack(id);
    returning.value = new Set([...returning.value].filter((bot) => bot !== id));
    const bot = botAt(id);
    const isBack = sent.kind === "done" || (bot !== null && !isArchived(bot));
    if (isBack) notice.value = { bot: id, name, kind: "back", text: backText(name, sent.kind === "done" ? sent.answer.messagesOfUser : 0) };
    else if (sent.kind === "refused") failed.value = new Map([...failed.value, [id, problemOf(sent.refusal)]]);
    return isBack;
  }

  let shown: ArchiveNotice | null = null;

  // Another page can archive the bot, remove it or bring it back while the question or the notice is here.
  function follow(): void {
    const asked = question.value;
    if (asked?.step === "asking") {
      const bot = botAt(asked.bot);
      if (!bot || isArchived(bot)) question.value = null;
    }
    // The answer comes before the state of the team, so a notice ends only after the state showed what it says.
    const said = notice.value;
    if (!said) return;
    const isTrue = holds(said, botAt(said.bot));
    if (!isTrue && shown === said) notice.value = null;
    if (isTrue) shown = said;
  }

  return { question, notice, returning, failed, ask, confirm, comeBack, follow, close: () => void (question.value?.step === "asking" && (question.value = null)), forget: () => void (notice.value = null) };
}

export type Archiving = ReturnType<typeof createArchiving>;
