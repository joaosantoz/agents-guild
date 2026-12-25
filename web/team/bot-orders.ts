import type { BotOrdersAnswer, BotView, StoppedBy } from "../../contract/team.ts";
import { atText, momentText } from "../list/time.ts";

type Order = BotOrdersAnswer["orders"][number];

// The bot that turned this one off. The server says it only when the bot is already off.
export const stoppedByOf = ({ state }: Pick<BotView, "state">): StoppedBy | null => (state.kind === "off" && state.reason === "stopped by a bot" ? (state.stoppedBy ?? null) : null);

export const turnedOffText = (name: string, by: StoppedBy, now: number): string => `${by.name} turned ${name} off ${atText(by.atMilliseconds, now)}.`;

export const turnedOffBy = ({ name }: Pick<StoppedBy, "name">): string => `Turned off by ${name}`;

export const turnedOffAt = (by: StoppedBy, now: number): string => `${turnedOffBy(by)} ${atText(by.atMilliseconds, now)}.`;

export type OrderLine = { readonly id: number; readonly text: string; readonly time: string; readonly reason: string | null };

export const orderLines = (orders: readonly Order[], now: number): readonly OrderLine[] =>
  orders.map(({ id, kind, author, reason, atMilliseconds }) => ({ id, text: kind === "stop" ? turnedOffBy(author) : `Turned on by ${author.name}`, time: momentText(atMilliseconds, now), reason }));

export const operatorQuestion = (name: string, project: string) => ({
  title: `Let ${name} turn other bots on and off?`,
  text: `It will be able to do it by itself, with the other bots of ${project}. A bot that is turned off stops at once, also in the middle of its work, and keeps its conversation.`,
  points: ["It has to say why it turns a bot off. You see who did it, when and why.", "It can't turn on a bot that you turned off, or that was never on.", "A bot that it turns on receives the messages that wait, and this spends tokens."],
});

export const operatorText = (isOperator: boolean, project: string): string => (isOperator ? `Only the bots of ${project}, and never on again one that you turned off.` : "It can't turn another bot on or off.");

// What stays off after the permission is taken back.
export function operatorTakenBackText(operator: number, bots: readonly Pick<BotView, "name" | "state">[]): string {
  const [first, ...others] = bots.filter((bot) => stoppedByOf(bot)?.bot === operator);
  if (!first) return "Taken back.";
  if (!others.length) return `Taken back. ${first.name}, which it turned off, stays off until you turn it on.`;
  return `Taken back. ${others.length + 1} bots that it turned off stay off until you turn them on.`;
}
