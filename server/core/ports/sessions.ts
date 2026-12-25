import type { ChosenModel } from "./models.ts";
import type { Session } from "./terminals.ts";

export type OffReason = "terminal closed" | "opened too often";

export type BotSession = {
  readonly id: number;
  readonly openedAtMilliseconds: number;
  readonly terminal: Session | null;
  readonly conversation: string | null;
  readonly hasReceived: boolean;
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
  begin(bot: number, conversation: string, nowMilliseconds: number, instructions?: string): number;
  locate(session: number, terminal: Session): void;
  end(session: number, nowMilliseconds: number, offReason: OffReason | null): void;
  turnOff(bot: number, reason: OffReason | null, nowMilliseconds: number): void;
  startRemoval(bot: number, nowMilliseconds: number): void;
  saveBox(terminal: Session, held: "stopped" | "typed text" | null): void;
  isSending(bot: number): boolean;
  doubtSending(bot: number, nowMilliseconds: number): void;
  saveConversation(session: number, conversation: string, arrivedAtMilliseconds: number): "saved" | "older" | "ofAnotherBot";
}
