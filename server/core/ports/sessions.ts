import type { BotStart, BotStartRefusal, BotOrder, BotStop, BotStopRefusal, KeptOff, StoppedBy } from "./bot-orders.ts";
import type { ChosenModel } from "./models.ts";
import type { Session } from "./terminals.ts";

// The app turned the bot off by itself.
export type AppOffReason = "terminal closed" | "opened too often" | "not opened after a limit" | "conversation not opened" | "conversation not chosen";
export type OffReason = AppOffReason | "stopped by a bot";

// What the app gave to the agent about the command "guild" when it opened, beside its instructions.
export type ToldCommand = { readonly kind: "given"; readonly text: string } | { readonly kind: "inInstructions" | "ownOption" };

export type BotSession = {
  readonly id: number;
  readonly openedAtMilliseconds: number;
  readonly terminal: Session | null;
  readonly conversation: string | null;
  readonly hasReceived: boolean;
  // The user chose this conversation, which began outside this app.
  readonly isChosen: boolean;
  readonly wasReady: boolean;
  // The last key that was typed in the page.
  readonly usedAtMilliseconds: number | null;
  // Null in a session from before the app gave it.
  readonly command: ToldCommand | null;
  // It opened with the rule that lets it open the images of its messages.
  readonly readsImages: boolean;
};

export type SessionBot = {
  readonly id: number;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly isOn: boolean;
  readonly offReason: OffReason | null;
  readonly stoppedBy: StoppedBy | null;
  readonly removingSinceMilliseconds: number | null;
  readonly archivedAtMilliseconds: number | null;
  readonly choice: ChosenModel | null;
  readonly session: BotSession | null;
};

type OpeningSaved = { readonly command: ToldCommand | null; readonly isNew: boolean; readonly readsImages?: boolean };

export interface SessionStore {
  bots(): readonly number[];
  bot(id: number): SessionBot | null;
  isOpen(session: number): boolean;
  openedSince(bot: number, milliseconds: number): number;
  lastConversation(bot: number): string | null;
  // It opened a conversation that already existed.
  isResumed(session: number): boolean;
  isChosen(bot: number, conversation: string): boolean;
  // The app began this conversation for the bot.
  isBegun(bot: number, conversation: string): boolean;
  // One session of the bot, or one with this conversation, was ready at least once.
  wasReady(bot: number, conversation?: string): boolean;
  // A message began to go to a session of the bot that has a conversation. One that was refused before it was typed doesn't count.
  wasUsed(bot: number): boolean;
  saveReady(session: number): void;
  // The bot that has this conversation here. A removed one doesn't count.
  ownerOf(conversation: string): number | null;
  begin(bot: number, conversation: string, nowMilliseconds: number, instructions?: string, isChosen?: boolean, opening?: OpeningSaved): number;
  // Null, with nothing saved, when a message began to go to the bot before this.
  beginUnused(bot: number, conversation: string, nowMilliseconds: number, instructions: string, isChosen: boolean, opening: OpeningSaved): number | null;
  locate(session: number, terminal: Session): void;
  end(session: number, nowMilliseconds: number, offReason: AppOffReason | null, isLost?: boolean): void;
  turnOff(bot: number, reason: AppOffReason | null, nowMilliseconds: number): void;
  // Null when the bot of this session may turn the other one on.
  startRefusal(start: BotStart, nowMilliseconds: number): BotStartRefusal | null;
  // Reads all of it again in the transaction that begins the session.
  beginAsBot(start: BotStart, conversation: string, nowMilliseconds: number, instructions: string, isChosen: boolean, opening: OpeningSaved): number | BotStartRefusal;
  // Reads the permission and the two bots in the transaction that turns the bot off. "isChanging" is asked there, after the rules.
  stopAsBot(stop: BotStop, isChanging: () => boolean, nowMilliseconds: number): { readonly kind: "stopped" } | BotStopRefusal;
  // Puts the mark of the user in the place of this order. Asked again, it is still "kept".
  keepOff(bot: number, order: number): KeptOff;
  // The newest first.
  ordersOf(bot: number, count: number): readonly BotOrder[] | null;
  startRemoval(bot: number, nowMilliseconds: number): void;
  saveBox(terminal: Session, held: "stopped" | "typed text" | null): void;
  saveKeys(terminal: Session, nowMilliseconds: number): void;
  // The session that the app closed at a question about a limit, while its turn still waits there, and how many opened after it.
  closedAtLimit(bot: number): { readonly session: number; readonly openedAfter: number } | null;
  isSending(bot: number): boolean;
  doubtSending(bot: number, nowMilliseconds: number): void;
  saveConversation(session: number, conversation: string, arrivedAtMilliseconds: number): "saved" | "older" | "ofAnotherBot";
}
