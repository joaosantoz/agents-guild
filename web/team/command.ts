import type { BotView } from "../../contract/team.ts";

export type CommandRow = { readonly title: string; readonly isDoubt: boolean; readonly opened: { readonly before: string; readonly text: string; readonly canCopy: boolean } | null };

type Known = Pick<BotView, "name" | "agent" | "command">;

// Without the information of the server, the profile says nothing.
export function commandRow({ name, agent, command }: Known): CommandRow | null {
  if (!command) return null;
  if (command.kind === "inInstructions") return { title: "Its instructions say how to write to the other bots", isDoubt: false, opened: null };
  if (command.kind === "given") return { title: "The app tells it how to write to the other bots", isDoubt: false, opened: { before: "This text comes from the app, and not from you:", text: command.text, canCopy: false } };
  const before = `The app can't give this text to ${agent}: the agent has no option for it, or its command in the configuration already has one. Put this text in the AGENTS.md of ${name}, and turn it off and on:`;
  return { title: "It may not know how to write to the other bots", isDoubt: true, opened: { before, text: command.text, canCopy: true } };
}

// A bot that was created in this page, with what the list says about it. It waits until the server knows if the bot learned the command.
export type CreatedBot = { readonly bot: number; readonly text: string | null; readonly isWaiting: boolean };

export const withCreated = (created: readonly CreatedBot[], bot: number, text: string | null): readonly CreatedBot[] => [...created, { bot, text, isWaiting: true }];

export const withoutText = (created: readonly CreatedBot[], text: string): readonly CreatedBot[] => created.map((one) => (one.text === text ? { ...one, text: null } : one));

export function afterCommand(created: readonly CreatedBot[], bots: readonly (Pick<BotView, "id"> & Known)[]): readonly CreatedBot[] {
  const settled = (one: CreatedBot): CreatedBot => {
    const bot = one.isWaiting ? bots.find(({ id }) => id === one.bot) : undefined;
    if (!bot?.command) return one;
    return { ...one, isWaiting: false, text: bot.command.kind === "ownOption" ? `${bot.name} may not know how to write to the other bots. Its profile says what to do.` : one.text };
  };
  const next = created.map(settled);
  return next.some((one, index) => one !== created[index]) ? next : created;
}
