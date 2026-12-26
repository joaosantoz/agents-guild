import type { BotDescriptionChange, CategoryChangeView } from "../../contract/team.ts";
import { atText } from "../list/time.ts";
import type { Refusal } from "./requests.ts";

// "before" is the text that can be read below the line. Null when there is none to show.
export type ShownChange = { readonly id: number; readonly text: string; readonly before: string | null };

export function jobChange({ id, author, before, atMilliseconds }: BotDescriptionChange, bot: number, now: number): ShownChange {
  const by = author.bot === bot ? `${author.name} itself` : author.name;
  const at = atText(atMilliseconds, now);
  return before ? { id, text: `Changed by ${by} ${at}.`, before } : { id, text: `Written by ${by} ${at}. It was empty before.`, before: null };
}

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
  text: `It will be able to change, by itself, the job and the category of each bot of ${project}, its own too. It can also create, rename and order the categories.`,
  points: ["The other bots read the job of a bot in their messages.", "You see who made the last change and when, and you can undo it.", "It can't remove a category, a bot or a permission."],
});

export const organizerText = (isOrganizer: boolean, project: string): string => (isOrganizer ? `Only the bots and the categories of ${project}.` : "It can't change the job or the category of a bot.");

export const organizerTakenBackText = "Taken back. What it changed stays.";
