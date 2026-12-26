import type { DatabaseSync } from "node:sqlite";
import type { QuestionAnswerStore } from "../../core/ports/question-answers.ts";

export function createQuestionAnswerStore(database: DatabaseSync): QuestionAnswerStore {
  return {
    save: ({ request, bot, sha256, sentAtMilliseconds }) => void database.prepare("insert into question_answer (request, bot, sha256, sent_ms) values (?, ?, ?, ?)").run(request, bot, sha256, sentAtMilliseconds),
    sentIn: (bot, from, to) =>
      database.prepare("select sha256, sent_ms from question_answer where bot = ? and sent_ms between ? and ?").all(bot, from, to).map((row) => ({ sha256: String(row["sha256"]), sentAtMilliseconds: Number(row["sent_ms"]) })),
  };
}
