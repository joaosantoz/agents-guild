import type { AnsweredPart } from "./conversations.ts";

export type SentAnswer = { readonly request: string; readonly bot: number; readonly parts: readonly AnsweredPart[]; readonly sentAtMilliseconds: number };

// The same for the same answers, in any order of the questions.
export const comparable = (parts: readonly AnsweredPart[]): string => JSON.stringify(parts.map(({ question, answer }) => [question, answer]).toSorted(([one], [other]) => (String(one) < String(other) ? -1 : 1)));

// It keeps only a digest of each answer, because the words are in the conversation of the bot.
export interface QuestionAnswerStore {
  save(answer: SentAnswer): void;
  // The page sent these answers to this bot in this time.
  wasSent(bot: number, parts: readonly AnsweredPart[], from: number, to: number): boolean;
}
