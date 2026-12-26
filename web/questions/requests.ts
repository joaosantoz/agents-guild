import type { AnsweredQuestion, AnswerQuestionRequest, QuestionContent } from "../../contract/question.ts";
import type { ErrorAnswer } from "../../contract/requests.ts";
import type { Ask } from "../connection.ts";
import { postTo, type Sent } from "../team/requests.ts";
import type { QuestionRequests } from "./model.ts";

export function questionRequests(ask: Ask, bot: number): QuestionRequests {
  const path = `/api/team/bots/${bot}/question`;
  return {
    read: async (request): Promise<Sent<QuestionContent>> => {
      try {
        const response = await ask(`${path}?${new URLSearchParams({ request })}`);
        if (response.ok) return { kind: "done", answer: (await response.json()) as QuestionContent };
        const { error } = (await response.json()) as ErrorAnswer;
        return { kind: "refused", refusal: { code: error.code, message: error.message, address: null } };
      } catch {
        return { kind: "refused", refusal: { code: "no_answer", message: "The server didn't answer.", address: null } };
      }
    },
    answer: ({ request, input }, answers) => postTo(ask, path, { request, input, answers } satisfies AnswerQuestionRequest, (response) => response.json() as Promise<AnsweredQuestion>),
  };
}
