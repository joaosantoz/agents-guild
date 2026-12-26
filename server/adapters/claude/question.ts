import type { AnsweredPart, Entry } from "../../core/ports/conversations.ts";
import type { AskedPart, PermissionReader } from "../../core/ports/permissions.ts";
import { type Fields, fieldsOf, textOf } from "../lines/fields.ts";

export const questionTool = "AskUserQuestion";

const most = 4;
const fewestOptions = 2;
const questionStart = "answer: ";
const questionWithoutText = "input needed";
// hc leaves out what can't be seen, and joins the lines.
const uncompared = /[\s\p{C}]+/gu;

const hasOnly = (fields: Fields, known: readonly string[]): boolean => Object.keys(fields).every((field) => known.includes(field));

const areDifferent = (texts: readonly string[]): boolean => new Set(texts).size === texts.length;

function listOf<Item>(value: unknown, fewest: number, read: (fields: Fields) => Item | null): readonly Item[] | null {
  if (!Array.isArray(value) || value.length < fewest || value.length > most) return null;
  const items = value.map((one) => read(fieldsOf(one)));
  return items.every((item) => item !== null) ? items : null;
}

function optionOf(fields: Fields): AskedPart["options"][number] | null {
  const { label, description } = fields;
  return hasOnly(fields, ["label", "description"]) && typeof label === "string" && label.trim() && typeof description === "string" ? { label, description } : null;
}

function partOf(fields: Fields): AskedPart | null {
  const { question, header, multiSelect } = fields;
  const options = listOf(fields.options, fewestOptions, optionOf);
  const isKnown = hasOnly(fields, ["question", "header", "options", "multiSelect"]) && typeof multiSelect === "boolean";
  if (!isKnown || !options || typeof question !== "string" || !question.trim() || typeof header !== "string") return null;
  return areDifferent(options.map(({ label }) => label)) ? { question, header, options, acceptsSeveral: multiSelect } : null;
}

// Null for anything that isn't exactly what Claude Code 2.1.358 sends, so the page never shows a question without a part of it.
export function questionIn(input: Fields | null): readonly AskedPart[] | null {
  if (!input || !hasOnly(input, ["questions"])) return null;
  const parts = listOf(input.questions, 1, partOf);
  return parts && areDifferent(parts.map(({ question }) => question)) ? parts : null;
}

const plain = (text: string): string => text.replaceAll(uncompared, "");

export function compareQuestion(shown: string | null, parts: readonly AskedPart[]): ReturnType<PermissionReader["compareQuestion"]> {
  if (shown === null || shown === questionWithoutText) return "notSaid";
  if (!shown.startsWith(questionStart)) return "different";
  const words = plain(shown.slice(questionStart.length));
  return parts.some(({ question, options }) => words.startsWith(plain(`${question}(${options[0]?.label}`))) ? "same" : "different";
}

export function answersIn(line: Fields, atMilliseconds: number): readonly Entry[] {
  const { questions, answers } = fieldsOf(line.toolUseResult);
  if (line.type !== "user" || line.isSidechain === true || !Array.isArray(questions) || typeof answers !== "object") return [];
  const given = fieldsOf(answers);
  const parts = questions.flatMap((one): readonly AnsweredPart[] => {
    const question = textOf(fieldsOf(one).question);
    return question === null ? [] : [{ question, answer: Object.hasOwn(given, question) ? textOf(given[question]) : null }];
  });
  return parts.length ? [{ kind: "answered", id: `${textOf(line.uuid) ?? ""}/answer`, atMilliseconds, parts }] : [];
}
