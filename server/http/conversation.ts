import { type ConversationAnswer, mostSentAsked, type SentStatesAnswer, type StepAnswer } from "../../contract/conversation.ts";
import { mostRunsAsked, type RunStatesAnswer } from "../../contract/work.ts";
import type { ReadConversation } from "../core/team/conversation.ts";
import type { ReadAround } from "../core/team/conversation-around.ts";
import type { OpenStep } from "../core/team/opened-step.ts";
import { failure } from "./answers.ts";
import type { Route } from "./routes.ts";

const refusals = {
  notFound: failure(404, "bot_not_found", "This bot doesn't exist anymore."),
  agentNotConfigured: failure(409, "agent_not_configured", "The agent of this bot isn't in the configuration."),
};
const twoPositions = failure(400, "two_positions", "Ask for only one place: before a position, after one, around a message or around one that the bot sent.");
const wrongPlace = failure(400, "wrong_place", "Give the number of a delivery with what=message or what=answer, or the number of a message that the bot sent.");
const unreadable = failure(503, "conversation_unreadable", "The conversation of this bot can't be read.");

const isNumber = (text: string | null): text is string => /^[1-9]\d{0,14}$/.test(text ?? "");

function targetIn(query: URLSearchParams): Parameters<ReadAround>[1] | null {
  const [around, what, sent] = [query.get("around"), query.get("what"), query.get("sent")];
  if (isNumber(sent)) return { message: Number(sent) };
  return isNumber(around) && (what === "message" || what === "answer") ? { delivery: Number(around), what } : null;
}

export function conversationRoute(read: ReadConversation, readAround: ReadAround): Route {
  return {
    method: "GET",
    pattern: "/api/team/bots/:id/conversation",
    answer: async ({ parameters: { id = "" }, query }) => {
      const [before, after] = [query.get("before"), query.get("after")];
      if (!isNumber(id)) return refusals.notFound;
      const places = ["before", "after", "around", "sent"].flatMap((name) => query.getAll(name));
      if (places.length > 1) return twoPositions;
      const isAround = places.length === 1 && before === null && after === null;
      const target = isAround ? targetIn(query) : null;
      if (isAround && !target) return wrongPlace;
      const part = await (target ? readAround(Number(id), target) : read(Number(id), before ?? after, after === null ? "back" : "on")).catch(() => null);
      if (!part) return unreadable;
      return typeof part === "string" ? refusals[part] : { status: 200, body: part satisfies ConversationAnswer };
    },
  };
}

const wrongStep = failure(400, "wrong_step", "Give the id of a step and its time in milliseconds.");
const stepRefusals = {
  ...refusals,
  notSupported: failure(409, "step_not_supported", "The app can't open the steps of this agent."),
  stepNotFound: failure(404, "step_not_found", "This step isn't in the last conversation of the bot."),
  tooLarge: failure(413, "step_too_large", "This step is too large to show."),
};

export function stepRoute(openStep: OpenStep): Route {
  return {
    method: "GET",
    pattern: "/api/team/bots/:id/step",
    answer: async ({ parameters: { id = "" }, query }) => {
      const [step, at] = [query.get("step") ?? "", query.get("at")];
      if (!isNumber(id)) return refusals.notFound;
      if (!isNumber(at) || step.length > 200 || !/\/\d{1,6}$/.test(step)) return wrongStep;
      const opened = await openStep(Number(id), { id: step, atMilliseconds: Number(at) }).catch(() => null);
      if (!opened) return unreadable;
      return typeof opened === "string" ? stepRefusals[opened] : { status: 200, body: opened satisfies StepAnswer };
    },
  };
}

const wrongRuns = failure(400, "wrong_runs", `Ask for 1 to ${mostRunsAsked} numbers of runs, with a comma between them.`);

function numbersIn(asked: string | null, most: number): readonly number[] | null {
  const numbers = (asked ?? "").split(",");
  return numbers.length <= most && numbers.every(isNumber) ? numbers.map(Number) : null;
}

export function runStatesRoute(runStates: (bot: number, runs: readonly number[]) => RunStatesAnswer): Route {
  return {
    method: "GET",
    pattern: "/api/team/bots/:id/runs",
    answer: async ({ parameters: { id = "" }, query }) => {
      const runs = numbersIn(query.get("runs"), mostRunsAsked);
      if (!isNumber(id)) return refusals.notFound;
      return runs ? { status: 200, body: runStates(Number(id), runs) satisfies RunStatesAnswer } : wrongRuns;
    },
  };
}

const wrongMessages = failure(400, "wrong_messages", `Ask for 1 to ${mostSentAsked} numbers of messages, with a comma between them.`);

export function sentStatesRoute(sentStates: (bot: number, messages: readonly number[]) => SentStatesAnswer["sent"]): Route {
  return {
    method: "GET",
    pattern: "/api/team/bots/:id/sent",
    answer: async ({ parameters: { id = "" }, query }) => {
      const messages = numbersIn(query.get("messages"), mostSentAsked);
      if (!isNumber(id)) return refusals.notFound;
      return messages ? { status: 200, body: { sent: sentStates(Number(id), messages) } satisfies SentStatesAnswer } : wrongMessages;
    },
  };
}
