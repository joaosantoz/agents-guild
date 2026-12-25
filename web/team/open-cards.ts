import type { BoardListAnswer } from "../../contract/board.ts";
import type { LineWork } from "../../contract/work.ts";
import type { Sent } from "../board/requests.ts";

const mostDone = 100_000;
const mostNamed = 5;
const open: readonly LineWork["kind"][] = ["waitsForBot", "answerWaits", "reminderWaits", "notConfirmed", "working", "inBackground", "needsUser"];

function namesOf(keys: readonly string[]): string {
  const named = keys.slice(0, mostNamed);
  return keys.length > named.length ? `${named.join(", ")} and ${keys.length - named.length} more` : named.join(", ").replace(/, (?=[^,]+$)/, " and ");
}

// What the question that removes a bot says about the cards that it hasn't finished.
export async function openCardsText(list: (project: number, doneShown: number) => Promise<Sent<BoardListAnswer>>, { id, project }: { readonly id: number; readonly project: number }, prefix: string): Promise<string | null> {
  const sent = await list(project, mostDone);
  if (sent.kind !== "done") return "It isn't known if it has started cards.";
  const keys = sent.answer.lines.filter(({ bot, work }) => bot === id && work && open.includes(work.kind)).map(({ number }) => `${prefix}-${number}`);
  return keys.length ? `It hasn't finished ${namesOf(keys)}. ${keys.length === 1 ? "Its run ends" : "Their runs end"} as interrupted, and ${keys.length === 1 ? "the card stays" : "the cards stay"} on the board.` : null;
}
