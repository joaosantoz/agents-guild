import type { BotDescriptionChange, BotLeadChange, BotLookChange, CategoryChangeView } from "../../contract/team.ts";
import { lookOf } from "../bots/choice.ts";
import { shades } from "../bots/colors.ts";
import { drawings } from "../bots/drawings.ts";
import { atText } from "../list/time.ts";
import type { Refusal } from "./requests.ts";

// "before" is the text that can be read below the line. Null when there is none to show.
export type ShownChange = { readonly id: number; readonly text: string; readonly before: string | null };

const authorText = ({ bot: author, name }: BotDescriptionChange["author"], bot: number): string => (author === bot ? `${name} itself` : name);

export function jobChange({ id, author, before, atMilliseconds }: BotDescriptionChange, bot: number, now: number): ShownChange {
  const by = authorText(author, bot);
  const at = atText(atMilliseconds, now);
  return before ? { id, text: `Changed by ${by} ${at}.`, before } : { id, text: `Written by ${by} ${at}. It was empty before.`, before: null };
}

// What the user had not chosen is what the page showed for the bot.
export function lookChange({ id, author, before, atMilliseconds }: BotLookChange, bot: number, now: number): ShownChange {
  const look = lookOf(bot, before);
  return { id, text: `Changed from ${drawings[look.class].name}, ${shades[look.color].name.toLowerCase()}, by ${authorText(author, bot)} ${atText(atMilliseconds, now)}.`, before: null };
}

export const leadChangeText = ({ id, author, atMilliseconds }: BotLeadChange, bot: number, now: number): ShownChange => ({ id, text: `${authorText(author, bot)} changed who this bot answers to ${atText(atMilliseconds, now)}.`, before: null });

function categoryText(change: CategoryChangeView): string {
  const { name } = change.author;
  if (change.kind === "moved") return `Moved from ${change.before ?? "no category"} by ${name}`;
  if (change.kind === "created") return `${name} created ${change.name}`;
  return change.kind === "renamed" ? `${name} renamed ${change.before} to ${change.name}` : `${name} changed the order`;
}

const shown = (change: CategoryChangeView | undefined, now: number): ShownChange | null => change ? { id: change.id, text: `${categoryText(change)} ${atText(change.atMilliseconds, now)}.`, before: null } : null;

export const moveOf = (changes: readonly CategoryChangeView[], bot: number, now: number): ShownChange | null => shown(changes.find((change) => change.kind === "moved" && change.bot === bot), now);

// What a bot did to the categories of the project. The category of one bot is in the profile of that bot.
export const changeOfCategories = (changes: readonly CategoryChangeView[], project: number, now: number): ShownChange | null => shown(changes.find((change) => change.kind !== "moved" && change.project === project), now);

export const undoRefusal = ({ code, message }: Refusal, lookAt: string): string => (code === "no_answer" ? `The server didn't answer. Look at ${lookAt} before you try again.` : message);

export const organizerQuestion = (name: string, project: string) => ({
  title: `Let ${name} organize the team?`,
  text: `It will be able to change, by itself, the job, the look, the category and the lead of each bot of ${project}, its own too. It can also create, rename and order the categories, and edit, remove and bring back the notes of the project, except your decisions.`,
  points: ["The other bots read the job of a bot in their messages.", "You see who made the last change of a bot or of the categories and when, and you can undo it.", "It can't remove a category, a bot or a permission."],
});

export const organizerText = (isOrganizer: boolean, project: string): string => (isOrganizer ? `Only the bots, the categories and the notes of ${project}.` : "It can't change the job, the look, the category or the lead of a bot, nor the notes of others.");

export const organizerTakenBackText = "Taken back. What it changed stays.";
