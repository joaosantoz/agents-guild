import type { ConversationHolder, OldConversationsAnswer, StartBotRequest } from "../../contract/old-conversations.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";
import { changeBot, type Sent } from "../team/requests.ts";

// "bot" has the conversation already, "holder" has it open, and "address" is the terminal that is in the way.
export type Refused = { readonly code: string; readonly message: string; readonly address: string | null; readonly bot: number | null; readonly holder: ConversationHolder | null };
export type Answered<Answer> = { readonly kind: "done"; readonly answer: Answer } | { readonly kind: "refused"; readonly refused: Refused } | { readonly kind: "noAnswer" };

export type OldRequests = {
  readonly list: (bot: number) => Promise<Answered<OldConversationsAnswer>>;
  readonly start: (bot: number, choice: StartBotRequest) => Promise<Answered<null>>;
  readonly stop: (bot: number) => Promise<Sent<null>>;
};

type Details = ErrorAnswer["error"] & { readonly bot?: number } & Partial<ConversationHolder>;

function refusedOf({ code, message, address, bot, process, folder }: Details): Refused {
  return { code, message, address: address ?? null, bot: bot ?? null, holder: process === undefined || folder === undefined ? null : { process, folder } };
}

async function answerOf<Answer>(response: Promise<Response>, read: (response: Response) => Promise<Answer>): Promise<Answered<Answer>> {
  try {
    const arrived = await response;
    if (arrived.ok) return { kind: "done", answer: await read(arrived) };
    return { kind: "refused", refused: refusedOf(((await arrived.json()) as { readonly error: Details }).error) };
  } catch {
    return { kind: "noAnswer" };
  }
}

export function oldRequests(ask: Ask): OldRequests {
  return {
    list: (bot) => answerOf(ask(`/api/team/bots/${bot}/old-conversations`), (response) => response.json() as Promise<OldConversationsAnswer>),
    start: (bot, choice) => answerOf(ask(`/api/team/bots/${bot}/start`, choice), async () => null),
    stop: (bot) => changeBot(ask, bot, "stop"),
  };
}
