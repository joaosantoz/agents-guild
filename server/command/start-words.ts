import type { CommandAnswer, StartAction } from "../../contract/command.ts";

export const startUsage = `To start a card for its bot, when the user gave you the permission:
  guild card start CARD --version V [--check C]

V is the version, and C the number of the Check, that "guild board show CARD" gave you.
Leave --check out when the card has no Check.
`;

const isNumber = (text: string): boolean => /^[1-9]\d{0,14}$/.test(text);

export function startActionOf([command, card, option, version = "", ...rest]: readonly string[]): StartAction | null {
  const [checkOption, check = "", ...others] = rest;
  if (command !== "start" || !card || option !== "--version" || !isNumber(version) || others.length) return null;
  if (rest.length && (checkOption !== "--check" || !isNumber(check))) return null;
  return { kind: "startCard", card, version: Number(version), check: rest.length ? Number(check) : null };
}

export const startText = ({ key, bot, version, waits }: Extract<CommandAnswer, { readonly kind: "cardStarted" }>): string => `${key} is started for ${bot}, in version ${version}.${waits ? ` It waits for other cards, and ${bot} receives it when they are done.` : ""}`;
