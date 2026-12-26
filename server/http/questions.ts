import type { AnsweredQuestion, AnswerQuestionRequest, PartAnswer, QuestionContent } from "../../contract/question.ts";
import type { Questions } from "../core/team/questions.ts";
import { failure, failures } from "./answers.ts";
import { ofBot } from "./permissions.ts";
import type { Route } from "./routes.ts";
import { uuid } from "./team.ts";

const pattern = "/api/team/bots/:id/question";
const notOpen = failure(409, "question_closed", "This question isn't open here anymore. Look at the terminal.");
const anotherInput = failure(409, "question_changed", "This isn't the question that the page showed. Nothing was sent.");
const notAnAnswer = failure(400, "question_not_answered", "Each part needs one of its options, or a text. Nothing was sent.");

const fieldsOf = (value: unknown): Readonly<Record<string, unknown>> => (typeof value === "object" && value !== null ? { ...value } : {});

function partIn(value: unknown): PartAnswer | null {
  const { question, options, text } = fieldsOf(value);
  const isKnown = typeof question === "string" && Array.isArray(options) && options.every((option) => typeof option === "string") && (text === null || typeof text === "string");
  return isKnown ? { question, options, text } : null;
}

function answerIn(body: unknown): AnswerQuestionRequest | null {
  const { request, input, answers } = fieldsOf(body);
  if (typeof request !== "string" || !uuid.test(request) || typeof input !== "string" || !Array.isArray(answers)) return null;
  const parts = answers.map(partIn);
  return parts.every((part) => part !== null) ? { request, input, answers: parts } : null;
}

export function questionRoutes(questions: Pick<Questions, "textOf" | "answer">): readonly Route[] {
  return [
    {
      method: "GET",
      pattern,
      answer: ofBot((bot, { query }) => {
        const content = questions.textOf(bot, query.get("request") ?? "");
        return content ? { status: 200, body: content satisfies QuestionContent } : notOpen;
      }),
    },
    {
      method: "POST",
      pattern,
      answer: ofBot((bot, { body }) => {
        const given = answerIn(body);
        if (!given) return failures.invalidBody;
        const result = questions.answer(bot, given.request, given.input, given.answers);
        if (result.kind === "anotherInput") return anotherInput;
        if (result.kind === "notAnAnswer") return notAnAnswer;
        return { status: 200, body: (result.kind === "alreadyAnswered" ? result : { kind: result.kind }) satisfies AnsweredQuestion };
      }),
    },
  ];
}
