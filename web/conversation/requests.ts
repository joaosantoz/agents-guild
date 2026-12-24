import type { ConversationAnswer } from "../../contract/conversation.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";
import type { ReadPart } from "./model.ts";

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
