import type { CommandAnswer, StartBotAction, StopAction } from "../../contract/command.ts";

type Started = Extract<CommandAnswer, { readonly kind: "botStarted" }>;

export function startBotActionOf([bot, ...others]: readonly string[]): StartBotAction | null {
  return bot && !others.length ? { kind: "startBot", bot } : null;
}

const startTexts: Readonly<Record<Started["now"], (bot: string) => string>> = {
  ready: (bot) => `${bot} is on.`,
  waitsForUser: (bot) => `${bot} is on, but a question in its terminal waits for the user. The app doesn't answer it.`,
  opening: (bot) => `${bot} was turned on, and its terminal is still opening.`,
  off: (bot) => `${bot} was turned on, and is off again.`,
  notOpened: (bot) => `${bot} was turned on, but the app found a problem with its terminal, which the user sees on the page. The app goes on trying.`,
};

export const startBotText = ({ bot, now }: Started): string => startTexts[now](bot);

export function stopActionOf([bot, option, reason, ...others]: readonly string[]): StopAction | null {
  return bot && option === "--reason" && reason !== undefined && !others.length ? { kind: "stopBot", bot, reason } : null;
}

export const stopText = ({ bot, isClosed }: Extract<CommandAnswer, { readonly kind: "botStopped" }>): string =>
  isClosed ? `${bot} is off. Its conversation goes on when it is turned on again.` : `${bot} is off, but its terminal didn't close yet, so it may still be working. The app goes on trying to close it.`;
