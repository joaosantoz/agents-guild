import type { ConversationHolder, OldConversation, OldConversationsAnswer } from "../../contract/old-conversations.ts";
import type { BotView } from "../../contract/team.ts";
import { dayText, hourText } from "../list/time.ts";
import { missingCode } from "../team/folder/text.ts";
import type { Refused } from "./requests.ts";

export type RowText = { readonly when: string; readonly author: string | null; readonly text: string | null };

// The day of the list of bots, always with the hour, because the user knows the conversation by it.
export const rowText = ({ lastMessage }: OldConversation, name: string, now: number): RowText =>
  lastMessage
    ? { when: `${dayText(lastMessage.atMilliseconds, now)}, ${hourText(lastMessage.atMilliseconds)}`, author: `${lastMessage.author === "bot" ? "from" : "to"} ${name}`, text: lastMessage.text }
    : { when: "No date", author: null, text: null };

export const noMessage = "The end of its file has no message.";
export const unreadFolder = "The app couldn't read the conversations in its folder.";

export function missingTexts({ unreadable, hasMore }: Pick<OldConversationsAnswer, "unreadable" | "hasMore">): readonly string[] {
  const files = unreadable === 1 ? "1 file couldn't be read, so it isn't here." : `${unreadable} files couldn't be read, so they aren't here.`;
  return [...(unreadable ? [files] : []), ...(hasMore ? ["The folder has older conversations that aren't here."] : [])];
}

export function waitingText(waiting: number, name: string): string | null {
  if (!waiting) return null;
  const messages = waiting === 1 ? "1 message waits, and goes" : `${waiting} messages wait, and go`;
  return `${messages} as soon as ${name} is ready. After that, you can't choose again.`;
}

export const openText = ({ process, folder }: ConversationHolder): string => `It is open in another program: process ${process}, in ${folder}. Close it there, and choose it again. This app doesn't close it.`;
export const confirmText = (name: string): string => `The app can't know if it is open in another program. If it is, close it there first: when two programs write in the same conversation, ${name} loses a part of it.`;
export const closesText = (name: string): string => `${name} closes the present one, and nothing of it is deleted. If it has messages, it stays in its folder and in this list.`;
export const noAnswerText = "The server didn't answer. Look at the bot before you try again.";
export const worksText = (name: string): string => `${name} is working. Turn it off to choose another.`;

export type Problem = { readonly text: string; readonly row: string | null; readonly address: string | null; readonly isFolderMissing?: true };

// Only what is wrong with one conversation stays below its row.
export function problemOf({ code, message, address, bot, holder }: Refused, row: string | null, nameOf: (bot: number) => string | null): Problem {
  if (code === "conversation_open" && holder) return { text: openText(holder), row, address: null };
  const owner = code === "conversation_of_bot" && bot !== null ? nameOf(bot) : null;
  if (code === "conversation_of_bot") return { text: owner ? `This conversation is of ${owner}.` : message, row, address: null };
  return { text: message, row: null, address, ...(code === missingCode && { isFolderMissing: true }) };
}

const choiceCodes: readonly string[] = ["conversation_not_chosen", "confirmation_needed", "conversation_missing"];

// A plain "Turn on" that the server refused, because the user has to choose first.
export const needsChoice = (code: string, bot: Pick<BotView, "canChooseConversation"> | null): boolean => choiceCodes.includes(code) || (code === "conversation_unreadable" && bot?.canChooseConversation === true);
