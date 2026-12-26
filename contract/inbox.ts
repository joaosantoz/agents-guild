import type { HeldBox } from "./queue.ts";
import type { BotDoing } from "./team.ts";
import type { CardMessage, EndedWaitReason, LastWords, WrittenAfter } from "./work.ts";

export type RepeatMessageRequest = { readonly mayRepeatWork: true };

export type RepeatMessageAnswer = { readonly message: number };

// `thread` is the first message of the thread, and is absent outside a thread.
type EndedMessage = { readonly delivery: number; readonly room: number | null; readonly thread?: number; readonly message: number | null; readonly reason: string; readonly text: string; readonly ofCard?: CardMessage };

type LineOfBot = { readonly bot: number; readonly sinceMilliseconds: number };

export type InboxLineView =
  | (LineOfBot & { readonly kind: "asks"; readonly call: number; readonly calls: number; readonly paragraph: string; readonly place: { readonly kind: "chat"; readonly delivery: number } | { readonly kind: "room"; readonly room: number; readonly thread?: number; readonly delivery: number | null; readonly message: number } | { readonly kind: "card"; readonly number: number } })
  // The text of `lastWords` has at most 300 characters, and `isCut` counts that.
  | (LineOfBot & { readonly kind: "needsUser"; readonly number: number; readonly run: number; readonly question: number; readonly text: string | null; readonly written?: WrittenAfter; readonly lastWords?: LastWords })
  | (LineOfBot & { readonly kind: "checkFailed" | "checkNeedsUser"; readonly card: { readonly number: number; readonly title: string } })
  // `cards` are the ones that need the user: removed, or taken to Done by a bot.
  | (LineOfBot & { readonly kind: "waitedCardRemoved" | "confirmDone"; readonly card: { readonly number: number; readonly title: string }; readonly cards: readonly number[] })
  // The bot may be removed, so `owner` has what the page shows of it.
  | (LineOfBot & { readonly kind: "waitEnded"; readonly card: { readonly number: number; readonly title: string }; readonly reason: EndedWaitReason; readonly owner: { readonly name: string; readonly project: number } })
  | (LineOfBot & { readonly kind: "question"; readonly address: string; readonly isKnown: boolean; readonly limit?: { readonly untilMilliseconds: number | null; readonly hasEnded: boolean } })
  // `waiting` comes only with "stopped by a bot": what waits in the queue of the bot, where a message of a card or of a room counts only as the card or the room.
  | (LineOfBot & { readonly kind: "off"; readonly waiting?: { readonly cards: number; readonly messages: number; readonly rooms: number }; readonly reason: "stopped by a bot" | "terminal closed" | "opened too often" | "not opened after a limit" | "conversation not opened" | "conversation not chosen" })
  | (LineOfBot & { readonly kind: "oldTerminal"; readonly address: string; readonly createdAtMilliseconds: number })
  | (LineOfBot & { readonly kind: "stopped"; readonly inDoubt: readonly number[]; readonly interrupted: readonly EndedMessage[]; readonly box: HeldBox | null; readonly waiting: number })
  | (LineOfBot & { readonly kind: "failed"; readonly failures: readonly EndedMessage[]; readonly lastFailureAtMilliseconds: number | null })
  | (LineOfBot & { readonly kind: "pair"; readonly other: number })
  | (LineOfBot & { readonly kind: "waits"; readonly messages: number; readonly why: string })
  // Its turn runs, and its conversation has nothing new for 20 minutes. `doing` is the last step that the app saw.
  | (LineOfBot & { readonly kind: "silent"; readonly doing: BotDoing | null })
  // One for each agent, with the first of the bots that wait.
  | (LineOfBot & { readonly kind: "limit"; readonly agent: string; readonly bots: readonly number[]; readonly nextTryAtMilliseconds: number | null });

export type CutTurnStays = "botOff" | "cardChanged" | "checkNotConfirmed" | "cardRefused";

// The page sends the cuts that it showed, by their deliveries. The answer has the ones that go on now, without those that another request took.
export type GoOnAfterCrashRequest = { readonly cuts: readonly number[] };
export type GoOnAfterCrashAnswer = { readonly goesOn: readonly number[] };

export type InboxView = {
  readonly lines: readonly InboxLineView[];
  readonly areQuestionsKnown: boolean;
  readonly botsWithNameOfUser: readonly number[];
  // The turns that a crash cut and that one request continues. `stays` says why one can't go on now. One with a card has its title, and another one has the author and the first words of the message that was cut. `bot` is the name of the bot that wrote it. Absent without any. Their bots also have their own lines.
  readonly crashes?: readonly { readonly crash: number; readonly sinceMilliseconds: number; readonly turns: readonly { readonly bot: number; readonly delivery: number; readonly card: number | null; readonly title: string | null; readonly message: { readonly author: "user" | "bot" | "app"; readonly bot: string | null; readonly firstWords: string } | null; readonly stays: CutTurnStays | null }[] }[];
};
