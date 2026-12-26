import { createHash } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import type { AnsweredPart } from "../../core/ports/conversations.ts";
import { comparable, type QuestionAnswerStore } from "../../core/ports/question-answers.ts";

const digestOf = (parts: readonly AnsweredPart[]): string => createHash("sha256").update(comparable(parts)).digest("hex");

export function createQuestionAnswerStore(database: DatabaseSync): QuestionAnswerStore {
  return {
    save: ({ request, bot, parts, sentAtMilliseconds }) => void database.prepare("insert into question_answer (request, bot, sha256, sent_ms) values (?, ?, ?, ?)").run(request, bot, digestOf(parts), sentAtMilliseconds),
    wasSent: (bot, parts, from, to) => database.prepare("select 1 from question_answer where bot = ? and sent_ms between ? and ? and sha256 = ?").get(bot, from, to, digestOf(parts)) !== undefined,
  };
}
