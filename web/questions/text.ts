import type { BotQuestions, ClosedQuestion, GivenAnswer, OpenQuestion, QuestionPart } from "../../contract/question.ts";
import { atText } from "../list/time.ts";
import { hiddenNotice, mostMarks, type Piece, shownFileLine } from "../permissions/command-text.ts";
import { saidIn, textsOf } from "./choices.ts";
import { type Attempt, type Ended, type Given, longestAnswer } from "./model.ts";

export type Foot = { readonly text: string; readonly isWarning: boolean; readonly isLocked: boolean };
export type Notice = { readonly text: string; readonly hasTerminal: boolean; readonly unsent: string };
export type PastPart = { readonly question: string; readonly answers: readonly string[] };
export type Past = { readonly parts: readonly PastPart[]; readonly by: string };

const lookThere = "Look at the terminal.";
const notConfirmed = `Your answer was sent, but Claude Code didn't confirm it. ${lookThere}`;
const noAnswer = `The server didn't answer, so the app doesn't know if your answer arrived. ${lookThere}`;
const notSent = "Your answer wasn't sent.";
export const changedText = `${notSent} The question changed.`;
export const tooLongText = "This question is too long to show here whole.";

export const asksText = (name: string): string => `${name} asks you something.`;

export function howToAnswer({ acceptsSeveral }: QuestionPart, isOnly: boolean): string {
  if (acceptsSeveral) return "Choose one or more.";
  return isOnly ? "Choose one. It is sent at once." : "Choose one.";
}

// Lines stay, and only what can't be seen is marked.
export const shownText = (text: string): readonly Piece[] => text.split("\n").flatMap((line, index) => [...(index ? [{ kind: "text", text: "\n" } as const] : []), ...shownFileLine(line)]);

const marksIn = (texts: readonly string[]): number => texts.flatMap(shownText).filter(({ kind }) => kind === "hidden").length;
const textsIn = ({ question, header, options }: QuestionPart): readonly string[] => [question, header, ...options.flatMap(({ label, description }) => [label, description])];

export const hiddenText = (part: QuestionPart): string => hiddenNotice(marksIn(textsIn(part))).join("");

// Each mark is an element, and too many of them stop the page while it draws.
export const isTooLong = (parts: readonly QuestionPart[]): boolean => marksIn(parts.flatMap(textsIn)) > mostMarks;

function alreadyText({ from, answers }: Given, isUsed = false): string {
  const counted = answers.flatMap(({ answer }) => answer ?? []).join("; ");
  return `${isUsed ? "Your answer wasn't used." : notSent} This question was already answered${from === "terminal" ? " in the terminal" : ""}${counted ? `: ${counted}${/[.!?]$/.test(counted) ? "" : "."}` : "."}`;
}

export type Seen = { readonly attempt: Attempt | null; readonly isConnected: boolean; readonly now: number };

const locked = (text: string): Foot => ({ text, isWarning: true, isLocked: true });
const sending: Foot = { text: "Sending…", isWarning: false, isLocked: true };

function sentAtOf({ answer }: OpenQuestion, attempt: Attempt | null): number | null {
  if (answer.kind === "sent") return answer.atMilliseconds;
  return attempt?.kind === "sent" ? attempt.atMilliseconds : null;
}

export function footOf(open: OpenQuestion, { attempt, isConnected, now }: Seen): Foot {
  if (attempt?.kind === "alreadyAnswered") return locked(alreadyText(attempt.given));
  if (attempt?.kind === "closed") return locked(`${notSent} This question isn't open anymore.`);
  const sentAt = sentAtOf(open, attempt);
  if (sentAt !== null) return now - sentAt < longestAnswer ? sending : locked(notConfirmed);
  if (attempt?.kind === "lost") return locked(noAnswer);
  if (attempt?.kind === "sending") return sending;
  if (open.answer.kind === "waitEnded") return locked("The time to answer here ended. Answer in the terminal.");
  if (!isConnected) return locked("No connection. Your answer can't be sent now.");
  return attempt?.kind === "refused" ? { text: `Not sent. ${attempt.message}`, isWarning: true, isLocked: false } : { text: "", isWarning: false, isLocked: false };
}

const wasTried = (attempt: Attempt | null): boolean => attempt?.kind === "sending" || attempt?.kind === "sent" || attempt?.kind === "lost";

const says = (text: string, hasTerminal = false): Omit<Notice, "unsent"> => ({ text, hasTerminal });

function noticeText({ request, attempt, atMilliseconds }: Ended, last: ClosedQuestion | null, hasNext: boolean, hasText: boolean, now: number): Omit<Notice, "unsent"> | null {
  const how = last?.request === request ? last.how : "notKnown";
  if (attempt?.kind === "alreadyAnswered") return says(alreadyText(attempt.given));
  if (how === "answeredHere") return wasTried(attempt) || (!attempt && !hasText) ? null : says(alreadyText({ kind: "alreadyAnswered", from: "page", answers: [] }));
  if (how === "answeredInTerminal") return attempt || hasText ? says(alreadyText({ kind: "alreadyAnswered", from: "terminal", answers: [] }, wasTried(attempt))) : null;
  // Until the server says that it closed, it can come back.
  if (attempt?.kind !== "closed" && last?.request !== request && now - atMilliseconds < longestAnswer) return null;
  if (attempt?.kind === "lost" || attempt?.kind === "sending") return says(noAnswer, true);
  if (attempt?.kind === "sent") return says(notConfirmed, true);
  if (!attempt && !hasText) return null;
  return says(hasNext ? changedText : `${notSent} This question isn't open anymore.`);
}

// What the conversation doesn't say about a question that left. A text that the user wrote is never lost.
export function noticeOf(ended: Ended, { last, hasNext, now }: { readonly last: ClosedQuestion | null; readonly hasNext: boolean; readonly now: number }): Notice | null {
  const own = textsOf(ended.choices);
  const notice = noticeText(ended, last, hasNext, own !== "", now);
  const unsent = [...ended.earlier.map(({ text }) => text), ...(notice && own ? [own] : [])].join("\n\n");
  if (!notice) return unsent ? { ...says(`${notSent} This question isn't open anymore.`), unsent } : null;
  return { ...notice, unsent };
}

export function fromBeforeText(name: string, before: { readonly request: string; readonly wasTried: boolean }, last: ClosedQuestion | null): string {
  if (before.wasTried) return `The app doesn't know if ${name} received this text of yours:`;
  const isAnswered = last?.request === before.request && last.how !== "notKnown";
  return isAnswered ? `${name} already has an answer to this question. This text of yours wasn't sent:` : `${name} doesn't have this question open anymore. This text of yours wasn't sent:`;
}

const byText = (from: "page" | "terminal", at: number, now: number): string => `${from === "page" ? "You answered" : "Answered in the terminal"} ${atText(at, now)}`;

export function pastOf(from: "page" | "terminal", parts: readonly GivenAnswer[], at: number, now: number): Past {
  const isAnswered = parts.some(({ answer }) => answer !== null);
  return { parts: parts.map(({ question, answer }) => ({ question, answers: answer === null ? [] : [answer] })), by: isAnswered ? byText(from, at, now) : `Closed without an answer ${atText(at, now)}` };
}

// The answer of this page, until the conversation has it. Without the word of the server that this one arrived, only the conversation knows which answer counted.
export function justAnswered({ request, attempt, parts, choices }: Ended, last: ClosedQuestion | null, now: number): Past | null {
  if (last?.request !== request || last.how !== "answeredHere" || attempt?.kind !== "sent") return null;
  return { parts: parts.map((part, index) => ({ question: part.question, answers: saidIn(part, choices[index] ?? { options: [], text: null }) })), by: byText("page", last.closedAtMilliseconds, now) };
}

// Why the page can't show the options of a question, or null when it is of another agent.
export function offText({ place }: Pick<BotQuestions, "place">): string | null {
  if (place === "agentCannot" || place === "here") return null;
  if (place === "off") return "Answering questions here is off. The README says how to turn it on.";
  if (place === "afterReopening") return "To answer questions here next time, turn this bot off and on again.";
  return "This bot starts with its own --settings, so questions can't be answered here.";
}
