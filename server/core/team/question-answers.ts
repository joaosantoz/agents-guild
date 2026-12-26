import { createHash } from "node:crypto";
import type { AnsweredPart } from "../ports/conversations.ts";
import type { Answers, AskedPart } from "../ports/permissions.ts";
import type { SentAnswer } from "../ports/question-answers.ts";
import { bytesOf, hasControls } from "../text.ts";

export type PartAnswer = { readonly question: string; readonly options: readonly string[]; readonly text: string | null };

// Claude Code takes an answer at once or never.
export const longestWayOfAnswer = 60_000;
const longestAnswer = 16 * 1024;
const betweenChoices = ", ";

function answerTo({ options, acceptsSeveral }: AskedPart, { options: chosen, text }: PartAnswer): string | null {
  const labels = options.map(({ label }) => label);
  const areKnown = chosen.every((label) => labels.includes(label)) && new Set(chosen).size === chosen.length;
  const isTextGood = text === null || (text.trim() !== "" && text.isWellFormed() && !hasControls(text) && bytesOf(text) <= longestAnswer);
  const count = chosen.length + (text === null ? 0 : 1);
  if (!areKnown || !isTextGood || count === 0 || (count > 1 && !acceptsSeveral)) return null;
  return [...labels.filter((label) => chosen.includes(label)), ...(text === null ? [] : [text])].join(betweenChoices);
}

// Null when a part has no answer or something isn't of its question. Claude Code would close the question with what is missing.
export function answersTo(parts: readonly AskedPart[], given: readonly PartAnswer[]): Answers | null {
  if (given.length !== parts.length) return null;
  const answers = parts.map((part) => {
    const own = given.find(({ question }) => question === part.question);
    const answer = own ? answerTo(part, own) : null;
    return answer === null ? null : ([part.question, answer] as const);
  });
  return answers.every((answer) => answer !== null) ? Object.fromEntries(answers) : null;
}

export const partsOf = (answers: Answers): readonly AnsweredPart[] => Object.entries(answers).map(([question, answer]) => ({ question, answer }));

const comparable = (parts: readonly AnsweredPart[]): string => JSON.stringify(parts.map(({ question, answer }) => [question, answer]).toSorted(([one], [other]) => (String(one) < String(other) ? -1 : 1)));

export const digestOf = (parts: readonly AnsweredPart[]): string => createHash("sha256").update(comparable(parts)).digest("hex");

export const areSameAnswers = (one: readonly AnsweredPart[], other: readonly AnsweredPart[]): boolean => comparable(one) === comparable(other);

export const areSameQuestions = (asked: readonly { readonly question: string }[], answered: readonly AnsweredPart[]): boolean => asked.length === answered.length && asked.every(({ question }) => answered.some((part) => part.question === question));

export function wasSentHere(sent: readonly Pick<SentAnswer, "sha256" | "sentAtMilliseconds">[], parts: readonly AnsweredPart[], atMilliseconds: number): boolean {
  const digest = digestOf(parts);
  return sent.some(({ sha256, sentAtMilliseconds }) => sha256 === digest && sentAtMilliseconds <= atMilliseconds && atMilliseconds - sentAtMilliseconds <= longestWayOfAnswer);
}
