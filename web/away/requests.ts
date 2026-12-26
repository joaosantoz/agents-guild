import type { AwayView, PresenceAnswer } from "../../contract/away.ts";
import type { Ask } from "../connection.ts";

async function answerOf<Answer>(ask: Ask, path: string, body?: unknown): Promise<Answer | null> {
  try {
    const response = await ask(path, body);
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

export const readAway = (ask: Ask): Promise<AwayView | null> => answerOf(ask, "/api/team/away");
export const sayPresent = (ask: Ask): Promise<PresenceAnswer | null> => answerOf(ask, "/api/team/presence", {});
