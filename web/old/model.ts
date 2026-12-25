import type { OldConversationsAnswer } from "../../contract/old-conversations.ts";
import { keepSame } from "../same.ts";
import type { OldRequests } from "./requests.ts";
import { noAnswerText, type Problem, problemOf, worksText } from "./text.ts";

type Cell<Value> = { value: Value };
export type MakeCell = <Value>(value: Value) => Cell<Value>;

// What the page knows about the bot at this moment. Without the terminals nobody knows if it works, so it counts as working.
export type Facts = { readonly name: string; readonly isOn: boolean; readonly isWorking: boolean };

export type Reading = { readonly kind: "notRead" | "failed" | "notOffered" } | { readonly kind: "read"; readonly answer: OldConversationsAnswer };

export type OldModelOptions = {
  readonly requests: OldRequests;
  readonly cell: MakeCell;
  // Null when the bot isn't in the team anymore.
  readonly factsOf: (bot: number) => Facts | null;
  readonly nameOf: (bot: number) => string | null;
  readonly wait: (milliseconds: number) => Promise<void>;
};

export type OldModel = ReturnType<typeof createOldModel>;

const pause = 250;
const mostPauses = 60;

const hasSomething = ({ present, conversations, unreadable, hasMore }: OldConversationsAnswer): boolean => conversations.length > 0 || unreadable > 0 || hasMore || present?.isNew === false;

// A row is the id of its conversation, or null for a new one.
export function createOldModel(bot: number, { requests, cell, factsOf, nameOf, wait }: OldModelOptions) {
  const reading = cell<Reading>({ kind: "notRead" });
  const problem = cell<Problem | null>(null);
  const question = cell<string | null>(null);
  // The user asked to choose another, with the bot on.
  const isOpen = cell(false);
  const isSending = cell(false);
  let readings = 0;

  const hasChoice = (): boolean => reading.value.kind === "failed" || (reading.value.kind === "read" && hasSomething(reading.value.answer));

  async function read(): Promise<void> {
    readings += 1;
    const current = readings;
    const isDuringChoice = isSending.value;
    const sent = await requests.list(bot);
    if (current !== readings) return;
    if (sent.kind === "done") reading.value = keepSame(reading.value, { kind: "read", answer: sent.answer });
    else reading.value = { kind: sent.kind === "refused" && sent.refused.code === "conversation_not_offered" ? "notOffered" : "failed" };
    if (!isDuringChoice && !isSending.value && problem.value?.row !== null) problem.value = null;
  }

  const say = (text: string): void => void (problem.value = { text, row: null, address: null });

  async function until(isTrue: () => boolean): Promise<void> {
    for (let pauses = 0; pauses < mostPauses && !isTrue(); pauses += 1) await wait(pause);
  }

  async function start(row: string | null, isConfirmed: boolean): Promise<boolean> {
    let sent = await requests.start(bot, { conversation: row, isConfirmed });
    for (let pauses = 0; pauses < mostPauses && sent.kind === "refused" && sent.refused.code === "still_closing"; pauses += 1) {
      await wait(pause);
      sent = await requests.start(bot, { conversation: row, isConfirmed });
    }
    if (sent.kind === "done") {
      isOpen.value = false;
      // The state of the page arrives after this answer. Until then the rows stay locked.
      await until(() => factsOf(bot)?.isOn !== false);
      return true;
    }
    if (sent.kind === "refused" && sent.refused.code === "confirmation_needed") question.value = row;
    else if (sent.kind === "refused") problem.value = problemOf(sent.refused, row, nameOf);
    else say(noAnswerText);
    if (problem.value && problem.value.row === null) await read();
    return false;
  }

  // The server turns off a bot that works if it is asked to, so the page looks again right before it asks.
  async function change(row: string | null): Promise<boolean> {
    const offered = await requests.list(bot);
    const facts = factsOf(bot);
    if (offered.kind === "refused") {
      isOpen.value = offered.refused.code !== "conversation_not_offered";
      say(offered.refused.message);
      return false;
    }
    if (offered.kind === "noAnswer") {
      say(noAnswerText);
      return false;
    }
    if (!facts) return false;
    if (facts.isOn && facts.isWorking) {
      say(worksText(facts.name));
      return false;
    }
    const stopped = facts.isOn ? await requests.stop(bot) : null;
    if (stopped?.kind === "refused") {
      say(stopped.refusal.message);
      return false;
    }
    // The state of the page says it a moment after the server.
    await until(() => factsOf(bot)?.isOn !== true);
    return start(row, true);
  }

  async function locked(work: () => Promise<boolean>): Promise<boolean> {
    if (isSending.value) return false;
    isSending.value = true;
    problem.value = null;
    question.value = null;
    try {
      return await work();
    } finally {
      isSending.value = false;
    }
  }

  return {
    reading: reading as Readonly<Cell<Reading>>,
    problem: problem as Readonly<Cell<Problem | null>>,
    question: question as Readonly<Cell<string | null>>,
    isOpen: isOpen as Readonly<Cell<boolean>>,
    isSending: isSending as Readonly<Cell<boolean>>,
    hasChoice,
    read,
    // True when the bot starts with this conversation.
    choose: async (row: string | null): Promise<boolean> => {
      if (!factsOf(bot)?.isOn) return locked(() => start(row, false));
      if (row === null) return locked(() => change(row));
      if (!isSending.value) {
        problem.value = null;
        question.value = row;
      }
      return false;
    },
    confirm: async (): Promise<boolean> => {
      const row = question.value;
      if (row === null) return false;
      return locked(() => (factsOf(bot)?.isOn ? change(row) : start(row, true)));
    },
    cancel: (): void => void (question.value = null),
    open: (): void => {
      problem.value = null;
      isOpen.value = true;
    },
    close: (): void => {
      problem.value = null;
      isOpen.value = false;
    },
    // The first message began to go while the choice was open. The server says why it is over.
    leave: async (): Promise<void> => {
      if (!isOpen.value || isSending.value) return;
      isOpen.value = false;
      question.value = null;
      const offered = await requests.list(bot);
      if (offered.kind === "refused") say(offered.refused.message);
    },
    forget: (): void => {
      if (isSending.value) return;
      problem.value = null;
      question.value = null;
      isOpen.value = false;
    },
  };
}
