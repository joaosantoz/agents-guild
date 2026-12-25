import type { ChosenModel } from "./models.ts";
import type { Session } from "./terminals.ts";

export type OffReason = "terminal closed" | "opened too often" | "not opened after a limit";

// What the app gave to the agent about the command "team" when it opened, beside its instructions.
export type ToldCommand = { readonly kind: "given"; readonly text: string } | { readonly kind: "inInstructions" | "ownOption" };

export type BotSession = {
  readonly id: number;
  readonly openedAtMilliseconds: number;
  readonly terminal: Session | null;
  readonly conversation: string | null;
  readonly hasReceived: boolean;
  // The last key that was typed in the page.
  readonly usedAtMilliseconds: number | null;
  // Null in a session from before the app gave it.
  readonly command: ToldCommand | null;
};

export type SessionBot = {
  readonly id: number;
  readonly name: string;
  readonly agent: string;
  readonly folder: string;
  readonly isOn: boolean;
  readonly offReason: OffReason | null;
  readonly removingSinceMilliseconds: number | null;
  readonly choice: ChosenModel | null;
  readonly session: BotSession | null;
};

export interface SessionStore {
  bots(): readonly number[];
  bot(id: number): SessionBot | null;
  isOpen(session: number): boolean;
  openedSince(bot: number, milliseconds: number): number;
  lastConversation(bot: number): string | null;
  begin(bot: number, conversation: string, nowMilliseconds: number, instructions?: string, opening?: { readonly command: ToldCommand | null; readonly isNew: boolean }): number;
  locate(session: number, terminal: Session): void;
  end(session: number, nowMilliseconds: number, offReason: OffReason | null): void;
  turnOff(bot: number, reason: OffReason | null, nowMilliseconds: number): void;
  startRemoval(bot: number, nowMilliseconds: number): void;
  saveBox(terminal: Session, held: "stopped" | "typed text" | null): void;
  saveKeys(terminal: Session, nowMilliseconds: number): void;
  // The session that the app closed at a question about a limit, while its turn still waits there, and how many opened after it.
  closedAtLimit(bot: number): { readonly session: number; readonly openedAfter: number } | null;
  isSending(bot: number): boolean;
  doubtSending(bot: number, nowMilliseconds: number): void;
  saveConversation(session: number, conversation: string, arrivedAtMilliseconds: number): "saved" | "older" | "ofAnotherBot";
}
