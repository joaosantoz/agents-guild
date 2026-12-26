import type { ShownFile } from "./attached-files.ts";
import type { ShownImage } from "./images.ts";
import type { GivenAnswer } from "./question.ts";
import type { BotDoing } from "./team.ts";
import type { SentReminder } from "./reminders.ts";
import type { CardMessage } from "./work.ts";
import type { ShownQuote } from "./quotes.ts";

export type ConversationAuthor = { readonly kind: "user" | "app" } | { readonly kind: "bot"; readonly bot: number; readonly name: string };

export type SentState = "waiting" | "sending" | "arrived" | "unconfirmed" | "finished" | "failed" | "interrupted" | "cancelled";

type Common = { readonly id: string; readonly atMilliseconds: number };
// The user cancelled the wait for a limit of the agent, so the app doesn't go on with the message.
type OfDelivery = { readonly delivery: number; readonly state: SentState; readonly waitCancelledAtMilliseconds?: number };
type Written = Common & { readonly text: string; readonly cutFrom: number | null };

export type Receiver = OfDelivery & { readonly bot: number; readonly name: string; readonly reason: string | null };

// `enteredTurn` is of a message that the agent took while it worked on another one.
export type ConversationEntry =
  | (Written & OfDelivery & { readonly kind: "message"; readonly author: ConversationAuthor; readonly message: number | null; readonly quote: ShownQuote | null; readonly images?: readonly ShownImage[]; readonly files?: readonly ShownFile[]; readonly reminder?: SentReminder; readonly ofCard?: CardMessage; readonly enteredTurn?: true })
  | (Written & OfDelivery & { readonly kind: "room"; readonly room: number; readonly roomName: string })
  | (Written & { readonly kind: "typed" })
  // What this bot wrote to other bots. Each one has the state of its own delivery, the last if it was sent again.
  | (Written & { readonly kind: "sent"; readonly message: number; readonly to: readonly Receiver[] })
  | (Written & { readonly kind: "reply"; readonly message: number | null })
  | (Common & { readonly kind: "step"; readonly title: string; readonly doing?: BotDoing })
  // The answer to a question of the agent, with the words of the conversation. Null is a part that has no answer.
  | (Common & { readonly kind: "answered"; readonly from: "page" | "terminal"; readonly parts: readonly GivenAnswer[] })
  // `stoppedByUser` is a Stop on the page. `card` is the number of the one that stopped with it.
  | (Common & { readonly kind: "ended"; readonly how: "complete" | "interrupted" | "failed"; readonly reason: string | null; readonly stoppedByUser?: { readonly card: number | null } });

export const mostSentAsked = 50;

// The answer to GET /api/team/bots/ID/sent?messages=1,2. A message that this bot didn't send isn't there.
export type SentStatesAnswer = { readonly sent: readonly { readonly message: number; readonly to: readonly Receiver[] }[] };

export type ConversationAnswer = {
  readonly entries: readonly ConversationEntry[];
  readonly older: string | null;
  readonly newer: string | null;
  readonly hasNewer: boolean;
  readonly startsAgain: boolean;
  // Only in a part around a message: its entry, or null with the last part when the conversation doesn't have it.
  readonly found?: string | null;
};
