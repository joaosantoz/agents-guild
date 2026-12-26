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
  | (Common & { readonly kind: "step"; readonly title: string; readonly doing?: BotDoing; readonly call?: string })
  // The answer to a question of the agent, with the words of the conversation. Null is a part that has no answer.
  | (Common & { readonly kind: "answered"; readonly from: "page" | "terminal"; readonly parts: readonly GivenAnswer[] })
  // `stoppedByUser` is a Stop on the page. `card` is the number of the one that stopped with it.
  | (Common & { readonly kind: "ended"; readonly how: "complete" | "interrupted" | "failed"; readonly reason: string | null; readonly stoppedByUser?: { readonly card: number | null } });

export type ShownText = { readonly text: string; readonly characters: number };

// The answer to GET /api/team/bots/ID/step?step=ID&at=MILLISECONDS, with the "id" and the "atMilliseconds" of its entry.
// A text has up to 20,000 characters, and "characters" is its whole size. It is plain text, never HTML.
// "running" says only that no result was written yet: a bot that is off can have such a step. "noResult" is one whose turn ended without it.
// "closed" is a step of a file that the app never opens. The kinds of what isn't text are in "others", such as "image".
export type StepState = "running" | "done" | "failed" | "noResult" | "notKnown";
export type StepAnswer = { readonly tool: string; readonly doing: BotDoing; readonly state: StepState } & (
  // `file` is the one that the step read, edited or wrote. Inside the folder of the bot, it is without that folder.
  | { readonly kind: "open"; readonly file?: string; readonly input: ShownText; readonly result: (ShownText & { readonly others: readonly string[] }) | "tooLarge" | null }
  | { readonly kind: "closed" }
);

export const mostSentAsked = 50;

// The answer to GET /api/team/bots/ID/sent?messages=1,2. A message that this bot didn't send isn't there.
export type SentStatesAnswer = { readonly sent: readonly { readonly message: number; readonly to: readonly Receiver[] }[] };

export type ConversationAnswer = {
  readonly entries: readonly ConversationEntry[];
  // The steps that failed, by their `call`. The step can be in this part or in another one, before or after it, so the page keeps the calls until `startsAgain`.
  // Left out only in an answer of an older server.
  readonly failedCalls?: readonly string[];
  readonly older: string | null;
  readonly newer: string | null;
  readonly hasNewer: boolean;
  readonly startsAgain: boolean;
  // Only in a part around a message: its entry, or null with the last part when the conversation doesn't have it.
  readonly found?: string | null;
};
