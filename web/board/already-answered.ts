import type { AnswerRunRequest } from "../../contract/work.ts";

// The bot reads it as the answer of the user, and finds the real one in its conversation.
export const alreadyAnsweredText = "I already answered in this conversation, after your question. Go on with that answer. If you can't find it, ask me again.";

// The same question has the same identifier in the card and in the Inbox, so the server does it once, also after a lost answer.
const identifiers = new Map<string, string>();

export function alreadyAnswered(run: number, question: number, newIdentifier: () => string): AnswerRunRequest {
  const key = `${run} ${question}`;
  const request = identifiers.get(key) ?? newIdentifier();
  identifiers.set(key, request);
  return { request, run, question, text: alreadyAnsweredText };
}

// Another page, or the bot, was faster: the page already shows what goes on.
export const isClosedQuestion = (code: string): boolean => code === "question_closed";
