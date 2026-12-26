import type { ConversationAfterMove, LookAtFolderAnswer, LostFolder } from "../../../contract/bot-folder.ts";
import type { BotView } from "../../../contract/team.ts";
import type { FolderRefusal } from "./requests.ts";

export const missingCode = "folder_missing";
const isMissing = ({ state }: Pick<BotView, "state">): boolean => state.kind === "stuck" && state.problem.kind === "folderMissing";

// Where the text of a missing folder is, there is also the way to change it.
export const saysMissing = (bot: Pick<BotView, "state">, refusal: { readonly code: string } | null): boolean => (refusal ? refusal.code === missingCode : isMissing(bot));

export const canChangeFolder = ({ state }: Pick<BotView, "state">): boolean => state.kind === "off" || state.kind === "stuck";

// The server refuses the change until the user turns this bot off.
export const stillOnText = ({ name, state }: Pick<BotView, "name" | "state">): string | null => (state.kind === "stuck" ? `${name} still counts as on, even with this problem. Turn it off in its profile first.` : null);

const refusals: Readonly<Record<string, (name: string) => string>> = {
  conversation_open: (name) => `The conversation of ${name} is open in another program. Close it there, and try again.`,
  old_terminal: (name) => `The old terminal of ${name} is still open, from before the copy was restored. Close it in the profile, and try again.`,
  turn_being_read: (name) => `The app is still reading the last answer of ${name}. Try again in a few seconds.`,
  message_being_sent: (name) => `A message is going to ${name} now. Try again in a few seconds.`,
  model_changing: (name) => `The model of ${name} is changing. Try again when it ends.`,
  bot_is_on: (name) => `${name} is on. Turn it off first.`,
  still_closing: (name) => `${name} is on. Turn it off first.`,
};

export const refusalText = ({ code, message }: Pick<FolderRefusal, "code" | "message">, name: string): string => refusals[code]?.(name) ?? message;

const unchanged = "Nothing was changed.";
export function changeRefusalText(refusal: FolderRefusal, name: string, isOfAnother: boolean): string {
  if (refusal.code === "no_answer") return refusal.message;
  const text = refusalText(refusal, name);
  if (text.includes(unchanged)) return text;
  return `${isOfAnother && !text.includes(name) ? `${name}: ` : ""}${text} ${unchanged}`;
}

const after: Readonly<Record<Exclude<ConversationAfterMove, "none">, (name: string) => string>> = {
  goesOn: (name) => `${name} goes on with its conversation.`,
  choose: (name) => `The conversation of ${name} wasn't found, so its old messages aren't shown here anymore. When you turn it on, you choose one of the new folder, or begin a new one.`,
  beginsNew: (name) => `The conversation of ${name} wasn't found, so its old messages aren't shown here anymore. It begins a new one when you turn it on.`,
  unknown: (name) => `It isn't known if ${name} can go on with its conversation. If it can't, it doesn't turn on, and says why.`,
};

const checksText = (checks: readonly string[]): readonly string[] => (checks.length ? [`The Check of ${checks.length === 1 ? checks[0] : `${checks.length} cards`} has to be confirmed again.`] : []);

export function conversationPoint({ conversation }: Pick<LookAtFolderAnswer, "conversation">, name: string): { readonly text: string; readonly isLost: boolean } | null {
  return conversation === "none" ? null : { text: after[conversation](name), isLost: conversation === "choose" || conversation === "beginsNew" };
}

export const otherPoints = ({ checks, hasInstructions }: Pick<LookAtFolderAnswer, "checks" | "hasInstructions">, name: string): readonly string[] => [
  "Its cards, rooms, permissions and the messages that wait stay.",
  ...checksText(checks),
  ...(hasInstructions ? [] : [`The new folder has no AGENTS.md, so ${name} opens without its instructions.`]),
];

const afterOfOther: Readonly<Record<Exclude<ConversationAfterMove, "none">, string>> = {
  goesOn: "It goes on with its conversation.",
  choose: "Its conversation wasn't found. You choose one when you turn it on.",
  beginsNew: "Its conversation wasn't found. It begins a new one.",
  unknown: "It isn't known if it can go on with its conversation.",
};

export function otherText(one: LostFolder): string {
  if (one.problem) return problemText(one.problem);
  return [...(one.conversation === "none" ? [] : [afterOfOther[one.conversation]]), ...checksText(one.checks), ...(one.hasInstructions ? [] : ["The new folder has no AGENTS.md, so it opens without its instructions."])].join(" ");
}

function problemText({ code, message }: Pick<FolderRefusal, "code" | "message">): string {
  if (code === "folder_not_found") return "This folder isn't there, or can't be reached.";
  return code === "bot_is_on" || code === "still_closing" ? "It is on. Turn it off first." : message;
}

export const togetherTitle = (count: number): string => `${count} other ${count === 1 ? "bot" : "bots"} lost ${count === 1 ? "its folder" : "their folders"} in the same place`;
export const changeText = (count: number): string => (count === 1 ? "Change folder" : `Change ${count} folders`);
export const doneText = (count: number): string => (count === 1 ? "Folder changed." : `${count} folders changed. They stay off until you turn them on.`);

type MarkedPath = { readonly start: string; readonly changed: string; readonly end: string };

// The part of each path that isn't in the other one, by whole names.
export function markedPaths(from: string, to: string): { readonly from: MarkedPath; readonly to: MarkedPath } {
  const [before, now] = [from.split(/(?<=\/)/), to.split(/(?<=\/)/)];
  const shortest = Math.min(before.length, now.length);
  const places = Array.from({ length: shortest }, (_item, index) => index);
  const start = places.find((index) => before[index] !== now[index]) ?? shortest;
  const end = places.find((index) => index >= shortest - start || before.at(-1 - index) !== now.at(-1 - index)) ?? shortest;
  const marked = (parts: readonly string[]): MarkedPath => ({ start: parts.slice(0, start).join(""), changed: parts.slice(start, parts.length - end).join(""), end: parts.slice(parts.length - end).join("") });
  return { from: marked(before), to: marked(now) };
}
