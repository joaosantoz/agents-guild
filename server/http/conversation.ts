import { type ConversationAnswer, mostSentAsked, type SentStatesAnswer } from "../../contract/conversation.ts";
import type { ReadConversation } from "../core/team/conversation.ts";
import { failure } from "./answers.ts";
import type { Route } from "./routes.ts";

const refusals = {
  notFound: failure(404, "bot_not_found", "This bot doesn't exist anymore."),
  agentNotConfigured: failure(409, "agent_not_configured", "The agent of this bot isn't in the configuration."),
};
const twoPositions = failure(400, "two_positions", "Ask for what comes before a position or after one, not both.");
const unreadable = failure(503, "conversation_unreadable", "The conversation of this bot can't be read.");

export function conversationRoute(read: ReadConversation): Route {
  return {
    method: "GET",
    pattern: "/api/team/bots/:id/conversation",
    answer: async ({ parameters: { id = "" }, query }) => {
      const [before, after] = [query.get("before"), query.get("after")];
      if (!/^[1-9]\d{0,14}$/.test(id)) return refusals.notFound;
      if (before !== null && after !== null) return twoPositions;
      const part = await read(Number(id), before ?? after, after === null ? "back" : "on").catch(() => null);
      if (!part) return unreadable;
      return typeof part === "string" ? refusals[part] : { status: 200, body: part satisfies ConversationAnswer };
    },
  };
}

const wrongMessages = failure(400, "wrong_messages", `Ask for 1 to ${mostSentAsked} numbers of messages, with a comma between them.`);

export function sentStatesRoute(sentStates: (bot: number, messages: readonly number[]) => SentStatesAnswer["sent"]): Route {
  return {
    method: "GET",
    pattern: "/api/team/bots/:id/sent",
    answer: async ({ parameters: { id = "" }, query }) => {
      const asked = (query.get("messages") ?? "").split(",");
      if (!/^[1-9]\d{0,14}$/.test(id)) return refusals.notFound;
      if (asked.length > mostSentAsked || !asked.every((number) => /^[1-9]\d{0,14}$/.test(number))) return wrongMessages;
      return { status: 200, body: { sent: sentStates(Number(id), asked.map(Number)) } satisfies SentStatesAnswer };
    },
  };
}
