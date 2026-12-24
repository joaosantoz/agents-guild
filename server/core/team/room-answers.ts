import type { RoomAnswer } from "../ports/rooms.ts";
import { problemWithText } from "./text.ts";

const pass = /^PASS\.?$/;

export function answerOf(text: string): RoomAnswer {
  const answer = text.toWellFormed();
  if (answer.trim() === "") return { kind: "notPosted", because: { kind: "emptyAnswer", detail: null } };
  if (pass.test(answer.trim())) return { kind: "notPosted", because: { kind: "passedTurn", detail: null } };
  const problem = problemWithText(answer);
  return problem === null ? { kind: "posted", text: answer } : { kind: "notPosted", because: { kind: "answerRefused", detail: problem } };
}

export const refusedAnswerText = ({ bot, room, problem }: { readonly bot: string; readonly room: string; readonly problem: string }): string =>
  `${bot} answered in the room "${room}", but the room didn't accept the answer. ${problem} The answer is only in the conversation of ${bot}.`;
