import type { CommandAnswer, StopAction } from "../../contract/command.ts";

export function stopActionOf([bot, option, reason, ...others]: readonly string[]): StopAction | null {
  return bot && option === "--reason" && reason !== undefined && !others.length ? { kind: "stopBot", bot, reason } : null;
}

export const stopText = ({ bot, isClosed }: Extract<CommandAnswer, { readonly kind: "botStopped" }>): string =>
  isClosed ? `${bot} is off. Its conversation goes on when it is turned on again.` : `${bot} is off, but its terminal didn't close yet, so it may still be working. The app goes on trying to close it.`;
