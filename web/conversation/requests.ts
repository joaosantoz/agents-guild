import type { ConversationAnswer, SentStatesAnswer } from "../../contract/conversation.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";
import type { ReadPart, ReadSent } from "./model.ts";

export function conversationRequests(ask: Ask): ReadPart {
  return async (bot, position) => {
    try {
      const response = await ask(`/api/team/bots/${bot}/conversation${position ? `?${new URLSearchParams(position)}` : ""}`);
      const answer: unknown = await response.json();
      if (response.ok) return { kind: "done", answer: answer as ConversationAnswer };
      return { kind: "refused", message: (answer as ErrorAnswer).error.message };
    } catch {
      return { kind: "noAnswer" };
    }
  };
}

// Without an answer the states stay as they are until the next look.
export function sentRequests(ask: Ask): ReadSent {
  return async (bot, messages) => {
    try {
      const response = await ask(`/api/team/bots/${bot}/sent?messages=${messages.join(",")}`);
      return response.ok ? ((await response.json()) as SentStatesAnswer).sent : null;
    } catch {
      return null;
    }
  };
}
